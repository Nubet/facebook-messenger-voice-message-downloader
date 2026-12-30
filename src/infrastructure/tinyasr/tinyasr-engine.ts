import type {
  Detection,
  Transcript,
  TranscriptionEngine,
} from '../../domain/transcription/transcription'

/** A worker per operation makes cancellation immediate and releases all WASM memory. */
export class TinyAsrEngine implements TranscriptionEngine {
  detect(audio: Float32Array, model: ArrayBuffer, signal: AbortSignal) {
    return this.execute<Detection>({kind: 'detect', audio: audio.slice(), model}, signal)
  }
  transcribe(
    audio: Float32Array,
    language: string,
    model: ArrayBuffer,
    vad: ArrayBuffer,
    signal: AbortSignal,
    progress: (value: number) => void
  ) {
    return this.execute<Transcript>(
      {kind: 'transcribe', audio: audio.slice(), language, model, vad},
      signal,
      progress
    )
  }
  private async execute<T>(
    request: {
      kind: string
      audio: Float32Array
      model: ArrayBuffer
      vad?: ArrayBuffer
      language?: string
    },
    signal: AbortSignal,
    progress?: (value: number) => void
  ): Promise<T> {
    signal.throwIfAborted()
    const response = await fetch(chrome.runtime.getURL('vendor/tinyasr/tinyasr.wasm'), {signal})
    if (!response.ok) throw new Error('The local speech engine could not be loaded.')
    const wasm = await response.arrayBuffer()
    signal.throwIfAborted()
    const worker = new Worker(new URL('./engine.worker.ts', import.meta.url))
    return new Promise<T>((resolve, reject) => {
      const cleanup = () => {
        clearTimeout(timeout)
        signal.removeEventListener('abort', abort)
        worker.terminate()
      }
      const abort = () => {
        cleanup()
        reject(new DOMException('Cancelled', 'AbortError'))
      }
      const timeout = setTimeout(() => {
        cleanup()
        reject(new Error('Transcription took too long. Try a shorter voice message.'))
      }, 10 * 60_000)
      signal.addEventListener('abort', abort, {once: true})
      worker.onerror = (event) => {
        event.preventDefault()
        cleanup()
        reject(new Error('The local speech engine stopped. Please retry.'))
      }
      worker.onmessageerror = () => {
        cleanup()
        reject(new Error('Could not read the transcription result.'))
      }
      worker.onmessage = (
        event: MessageEvent<{kind: string; value: number; result: T; message: string}>
      ) => {
        if (event.data.kind === 'progress') {
          progress?.(event.data.value)
          return
        }
        cleanup()
        if (event.data.kind === 'result') resolve(event.data.result)
        else reject(new Error(event.data.message))
      }
      worker.postMessage({...request, wasm}, [
        wasm,
        request.audio.buffer,
        request.model,
        ...(request.vad ? [request.vad] : []),
      ])
    })
  }
}
