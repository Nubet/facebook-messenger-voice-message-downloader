import {LANGUAGE_MODEL, SPEECH_MODEL, modelForLanguage} from '../../domain/models/catalog'
import type {ModelRepository} from '../../domain/models/model-repository'
import type {
  TranscriptionEngine,
  TranscriptionState,
} from '../../domain/transcription/transcription'

/** One operation owns its audio until completion, cancellation or explicit release. */
export class TranscriptionService {
  private audio: Float32Array | null = null
  private abort: AbortController | null = null
  private language = 'auto'
  constructor(
    private models: ModelRepository,
    private engine: TranscriptionEngine,
    private emit: (state: TranscriptionState) => void
  ) {}

  setAudio(audio: Float32Array) {
    this.cancel()
    this.audio = audio
  }
  cancel() {
    this.abort?.abort()
    this.abort = null
  }
  forgetAudio() {
    this.cancel()
    this.audio = null
  }
  release() {
    this.cancel()
    this.audio = null
    this.emit({status: 'idle'})
  }

  async run(language: string) {
    this.cancel()
    if (!this.audio) {
      this.emit({
        status: 'error',
        message: 'Audio is no longer available. Open the voice message and try again.',
      })
      return
    }
    const controller = new AbortController()
    this.abort = controller
    const signal = controller.signal
    this.language = language
    this.emit({status: 'working', label: 'Loading model…'})
    try {
      if (language === 'auto') {
        const lid = await this.models.read(LANGUAGE_MODEL)
        signal.throwIfAborted()
        if (!lid) {
          this.emit({status: 'model-required', modelIds: [LANGUAGE_MODEL.id], language})
          return
        }
        this.emit({status: 'working', label: 'Detecting language…'})
        const detection = await this.engine.detect(this.audio, lid, signal)
        signal.throwIfAborted()
        if (!detection || detection.confidence < 0.6 || !modelForLanguage(detection.language)) {
          this.emit({status: 'language-required'})
          return
        }
        language = detection.language
        this.language = language
      }
      const model = modelForLanguage(language)
      if (!model) {
        this.emit({status: 'language-required'})
        return
      }
      const installed = await this.models.list()
      signal.throwIfAborted()
      const missing = [model, SPEECH_MODEL].filter(
        (item) => !installed.some((record) => record.id === item.id)
      )
      if (missing.length) {
        this.emit({status: 'model-required', modelIds: missing.map((item) => item.id), language})
        return
      }
      this.emit({status: 'working', label: 'Loading model…'})
      const data = await this.models.read(model)
      const vad = await this.models.read(SPEECH_MODEL)
      signal.throwIfAborted()
      if (!data || !vad) throw new Error('Model was removed. Please download it again.')
      const result = await this.engine.transcribe(
        this.audio,
        language,
        data,
        vad,
        signal,
        (progress) => {
          if (!signal.aborted) this.emit({status: 'working', label: 'Transcribing…', progress})
        }
      )
      signal.throwIfAborted()
      this.emit({status: 'done', result})
    } catch (error) {
      if (!signal.aborted)
        this.emit({
          status: 'error',
          message: error instanceof Error ? error.message : 'Transcription failed. Please retry.',
        })
    }
  }
  resume() {
    return this.run(this.language)
  }
}
