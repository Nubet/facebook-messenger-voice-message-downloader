/// <reference lib="webworker" />
import type {Detection, Transcript} from '../../domain/transcription/transcription'

type WasmApi = {memory: WebAssembly.Memory} & Record<string, (...args: number[]) => number>
type Request =
  | {kind: 'detect'; wasm: ArrayBuffer; audio: Float32Array; model: ArrayBuffer}
  | {
      kind: 'transcribe'
      wasm: ArrayBuffer
      audio: Float32Array
      model: ArrayBuffer
      vad: ArrayBuffer
      language: string
    }
type Word = {text: string; join?: boolean}

const scope = self as unknown as DedicatedWorkerGlobalScope
scope.onmessage = async (event: MessageEvent<Request>) => {
  try {
    const request = event.data
    const {instance} = await WebAssembly.instantiate(request.wasm, {
      env: {now: () => performance.now() / 1000},
    })
    // The pinned TinyASR C ABI exports memory plus numeric pointer functions.
    const api = instance.exports as unknown as WasmApi
    const memory = () => new Uint8Array(api.memory.buffer)
    const string = (pointer: number) => {
      if (!pointer) return ''
      const bytes = memory()
      let end = pointer
      while (end < bytes.length && bytes[end]) end++
      return new TextDecoder().decode(bytes.subarray(pointer, end))
    }
    const put = (data: ArrayBuffer, prefix = 'tinyasr') => {
      const pointer = api[`${prefix}_alloc`](data.byteLength)
      if (!pointer) throw new Error('Not enough memory to load this model.')
      memory().set(new Uint8Array(data), pointer)
      return pointer
    }
    if (request.kind === 'detect') {
      const pointer = put(request.model, 'tinylid')
      const handle = api.tinylid_load(pointer, request.model.byteLength)
      api.tinylid_dealloc(pointer, request.model.byteLength)
      if (!handle) throw new Error('Could not load language detection model.')
      // Bound detection work; very short / uncertain clips require a manual choice.
      const audio = speechSamples(request.audio).subarray(0, 20 * 16000)
      let result: Detection = null
      if (audio.length >= 16000) {
        const samples = put(audio.slice().buffer, 'tinylid')
        const count = api.tinylid_num_languages(handle)
        const output = api.tinylid_alloc(count * 4)
        const rc = api.tinylid_predict(handle, samples, audio.length, 16000, 0, output)
        if (rc === 0) {
          const probabilities = new Float32Array(api.memory.buffer, output, count)
          let best = 0
          for (let index = 1; index < count; index++)
            if (probabilities[index] > probabilities[best]) best = index
          const aliases: Record<string, string> = {
            zh: 'zh-Hans',
            uz: 'uz-Latn',
            no: 'no-Bokmål',
            nn: 'no-Nynorsk',
            kmr: 'ku-Kurmanji',
            ckb: 'ku-Sorani',
          }
          const detected = string(api.tinylid_language(handle, best))
          result = {language: aliases[detected] ?? detected, confidence: probabilities[best]}
        }
      }
      scope.postMessage({kind: 'result', result})
      return
    }
    const model = put(request.model),
      vad = put(request.vad),
      error = api.tinyasr_alloc(512)
    const handle = api.tinyasr_load(
      model,
      request.model.byteLength,
      vad,
      request.vad.byteLength,
      error,
      512
    )
    api.tinyasr_dealloc(model, request.model.byteLength)
    api.tinyasr_dealloc(vad, request.vad.byteLength)
    if (!handle) throw new Error(string(error) || 'Could not load speech model.')
    const languageBytes = new TextEncoder().encode(request.language + '\0')
    const language = put(languageBytes.buffer)
    const file = api.tinyasr_file_new(handle, language, 1, error, 512)
    if (!file) throw new Error(string(error) || 'Could not start transcription.')
    const words: Word[] = []
    const drain = () => {
      for (let pointer; (pointer = api.tinyasr_file_next(file));) {
        const value: unknown = JSON.parse(string(pointer))
        if (Array.isArray(value))
          for (const word of value) {
            if (typeof word === 'object' && word !== null && typeof word.text === 'string')
              words.push(word)
          }
      }
    }
    for (let offset = 0; offset < request.audio.length; offset += 80000) {
      const chunk = request.audio.slice(offset, offset + 80000)
      const samples = put(chunk.buffer)
      api.tinyasr_file_push(file, samples, chunk.length)
      api.tinyasr_dealloc(samples, chunk.byteLength)
      drain()
      scope.postMessage({
        kind: 'progress',
        value: Math.min(1, (api.tinyasr_file_position(file) * 16000) / request.audio.length),
      })
    }
    api.tinyasr_file_finish(file)
    drain()
    api.tinyasr_file_free(file)
    const text = words
      .map(
        (word, index) => (index && !word.join && !word.text.startsWith('\n') ? ' ' : '') + word.text
      )
      .join('')
      .trim()
    scope.postMessage({
      kind: 'result',
      result: {text, language: request.language} satisfies Transcript,
    })
  } catch (error) {
    scope.postMessage({
      kind: 'error',
      message: error instanceof Error ? error.message : 'Local transcription failed.',
    })
  }
}

/** Remove silence before language identification. */
function speechSamples(audio: Float32Array) {
  const chunks: Float32Array[] = []
  for (let offset = 0; offset < audio.length; offset += 480) {
    const frame = audio.subarray(offset, offset + 480)
    let power = 0
    for (const sample of frame) power += sample * sample
    if (power / frame.length > 0.00001) chunks.push(frame)
  }
  const result = new Float32Array(chunks.reduce((size, chunk) => size + chunk.length, 0))
  let offset = 0
  for (const chunk of chunks) {
    result.set(chunk, offset)
    offset += chunk.length
  }
  return result
}
