const MAX_AUDIO_BYTES = 64 * 1024 * 1024
export const TRANSCRIPTION_SAMPLE_RATE = 16_000
export const MAX_TRANSCRIPTION_SECONDS = 600

/** Reads audio into memory without creating a user download. */
export async function readAudio(url: string, signal?: AbortSignal): Promise<ArrayBuffer> {
  diagnosticInfo('audio.fetch.started', {url})
  let response: Response
  try {
    response = await fetch(url, {credentials: 'include', signal})
  } catch (error) {
    diagnosticError('audio.fetch.failed', error, {url})
    if (signal?.aborted) throw error
    throw new Error('Could not read the voice message. Check your connection, then try again.')
  }
  diagnosticInfo('audio.fetch.headers', {
    url,
    status: response.status,
    mimeType: response.headers.get('content-type'),
    bytes: response.headers.get('content-length'),
  })
  if (!response.ok) throw new Error('The audio could not be loaded. Play the voice message briefly, then try again.')
  const reader = response.body?.getReader()
  if (!reader) throw new Error('Audio response is empty.')
  const chunks: Uint8Array<ArrayBuffer>[] = []
  let size = 0
  try {
    while (true) {
      const {done, value} = await reader.read()
      if (done) break
      size += value.byteLength
      if (size > MAX_AUDIO_BYTES)
        throw new Error('This audio file is too large to process locally.')
      chunks.push(value)
    }
  } finally {
    await reader.cancel().catch(() => {})
    reader.releaseLock()
  }
  diagnosticInfo('audio.fetch.completed', {url, bytes: size})
  return new Blob(chunks).arrayBuffer()
}

export async function decodeAudio(bytes: ArrayBuffer, sampleRate?: number): Promise<AudioBuffer> {
  diagnosticInfo('audio.decode.started', {bytes: bytes.byteLength})
  // OfflineAudioContext needs no playback permission or user gesture.
  const context = sampleRate
    ? new OfflineAudioContext(1, 1, sampleRate)
    : new AudioContext()
  try {
    const audio = await context.decodeAudioData(bytes.slice(0))
    diagnosticInfo('audio.decode.completed', {
      duration: audio.duration,
      sampleRate: audio.sampleRate,
      channels: audio.numberOfChannels,
    })
    return audio
  } catch (error) {
    diagnosticError('audio.decode.failed', error)
    throw new Error('This audio format could not be read. Play the voice message briefly, then try again.')
  } finally {
    if (context instanceof AudioContext) await context.close()
  }
}

export async function prepareTranscriptionAudio(
  bytes: ArrayBuffer
): Promise<Float32Array<ArrayBuffer>> {
  const audio = await decodeAudio(bytes, TRANSCRIPTION_SAMPLE_RATE)
  if (audio.duration > MAX_TRANSCRIPTION_SECONDS) {
    throw new Error('Transcription supports voice messages up to 10 minutes.')
  }
  if (!audio.length) throw new Error('This voice message is empty.')
  const context = new OfflineAudioContext(
    1,
    Math.ceil(audio.duration * TRANSCRIPTION_SAMPLE_RATE),
    TRANSCRIPTION_SAMPLE_RATE
  )
  const source = context.createBufferSource()
  source.buffer = audio
  source.connect(context.destination)
  source.start()
  const rendered = await context.startRendering()
  return rendered.getChannelData(0).slice()
}
import {diagnosticInfo, diagnosticError} from '../../shared/diagnostics'
