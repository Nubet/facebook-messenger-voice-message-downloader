export type Transcript = {text: string; language: string}
export type Detection = {language: string; confidence: number} | null
export type TranscriptionState =
  | {status: 'idle'}
  | {status: 'working'; label: string; progress?: number}
  | {status: 'model-required'; modelIds: string[]; language: string}
  | {status: 'language-required'}
  | {status: 'done'; result: Transcript}
  | {status: 'error'; message: string}

export interface TranscriptionEngine {
  detect(audio: Float32Array, model: ArrayBuffer, signal: AbortSignal): Promise<Detection>
  transcribe(
    audio: Float32Array,
    language: string,
    model: ArrayBuffer,
    vad: ArrayBuffer,
    signal: AbortSignal,
    progress: (value: number) => void
  ): Promise<Transcript>
}
