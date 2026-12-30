import type {AudioCandidate} from '../../domain/audio/audio-candidate'
import {isRecord} from '../../shared/is-record'
import {diagnosticInfo, diagnosticError} from '../../shared/diagnostics'
import {fingerprintAudio} from '../../infrastructure/audio/audio-fingerprint'

type BlobDetectedMessage = {
  source: 'VOICE_MESSAGE_DOWNLOADER'
  type: 'audio.blob-detected'
  blobUrl: string
  blobType: string
  durationMs: number
  blobData?: ArrayBuffer
}

export type AudioCandidateHandler = (candidate: AudioCandidate) => void

export class BlobAudioSource {
  private listening = false
  private ownedUrls = new Set<string>()

  constructor(
    private readonly onCandidate: AudioCandidateHandler,
    private readonly onRevoked: (url: string) => void = () => {}
  ) {}

  start() {
    if (this.listening) return

    this.listening = true
    diagnosticInfo('blob-source.started')
    this.postCaptureState(true)
    window.addEventListener('message', this.handleMessage)
  }

  stop() {
    if (!this.listening) return

    this.listening = false
    this.postCaptureState(false)
    window.removeEventListener('message', this.handleMessage)
    this.ownedUrls.forEach((url) => { URL.revokeObjectURL(url); this.onRevoked(url) })
    this.ownedUrls.clear()
  }

  private postCaptureState(enabled: boolean) {
    window.postMessage(
      {
        source: 'VOICE_MESSAGE_DOWNLOADER',
        type: 'audio.capture-state',
        enabled,
      },
      '*'
    )
  }

  private handleMessage = (event: MessageEvent<unknown>) => {
    if (
      event.source === window &&
      isRecord(event.data) &&
      event.data.source === 'VOICE_MESSAGE_DOWNLOADER'
    ) {
      if (
        event.data.type === 'audio.interceptor-diagnostic' &&
        typeof event.data.event === 'string'
      ) {
        const details = isRecord(event.data.details) ? event.data.details : {}
        diagnosticInfo('page.interceptor', {
          step: event.data.event.slice(0, 80),
          mimeType: details.mimeType,
          bytes: details.bytes,
          enabled: details.enabled,
          captureEnabled: details.captureEnabled,
          durationMs: details.durationMs,
          code: details.code,
        })
        return
      }
      if (event.data.type === 'audio.blob-detected' && !isBlobDetectedMessage(event.data))
        diagnosticInfo('blob-source.rejected', {
          reason: 'invalid-message',
          hasBuffer: event.data.blobData !== undefined,
          durationMs: event.data.durationMs,
        })
    }
    if (event.source !== window || !isBlobDetectedMessage(event.data)) return

    const message = event.data
    diagnosticInfo('blob-source.received', {
      url: message.blobUrl,
      bytes: message.blobData?.byteLength,
      mimeType: message.blobType,
      durationMs: message.durationMs,
    })
    const blob = message.blobData ? new Blob([message.blobData], {type: message.blobType}) : null
    const url = blob ? URL.createObjectURL(blob) : message.blobUrl

    if (message.blobData) {
      this.ownedUrls.add(url)
      if (this.ownedUrls.size > 200) {
        const oldest = this.ownedUrls.values().next().value
        if (oldest) {
          URL.revokeObjectURL(oldest)
          this.onRevoked(oldest)
          this.ownedUrls.delete(oldest)
        }
      }
    }

    const candidate: AudioCandidate = {
      url,
      originalUrl: message.blobUrl,
      durationMs: message.durationMs,
      mimeType: message.blobType,
      source: 'blob',
      context: {tabId: null, frameId: 0},
    }
    if (!blob) {
      this.onCandidate(candidate)
      return
    }
    void blob.arrayBuffer()
      .then(fingerprintAudio)
      .catch((error: unknown) => {
        diagnosticError('audio.fingerprint.failed', error, {source: 'blob'})
        return undefined
      })
      .then((contentHash) => {
        if (this.listening && this.ownedUrls.has(url))
          this.onCandidate({...candidate, contentHash})
      })
  }
}

function isBlobDetectedMessage(value: unknown): value is BlobDetectedMessage {
  if (!isRecord(value)) return false

  return (
    value.source === 'VOICE_MESSAGE_DOWNLOADER' &&
    value.type === 'audio.blob-detected' &&
    typeof value.blobUrl === 'string' &&
    typeof value.blobType === 'string' &&
    typeof value.durationMs === 'number' &&
    (value.blobData === undefined || isAllowedAudioBuffer(value.blobData))
  )
}

function isAllowedAudioBuffer(value: unknown): value is ArrayBuffer {
  try {
    // Firefox delivers page messages across realms; instanceof rejects their ArrayBuffers.
    const byteLength = Object.getOwnPropertyDescriptor(ArrayBuffer.prototype, 'byteLength')!.get!
    return byteLength.call(value) <= 64 * 1024 * 1024
  } catch {
    return false
  }
}
