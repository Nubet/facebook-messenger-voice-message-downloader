import {resolvePlayerSource} from './media/player-source'
import {startContentLifecycle, type ContentPipeline} from './content-lifecycle'
import {getPlayerAdapter} from './dom/get-player-adapter'
import {BlobAudioSource} from './media/blob-audio-source'
import {downloadBlobUrl} from './media/blob-downloader'
import {downloadAsWav} from './media/audio-converter'
import {resolveAudioDuration} from './media/audio-analyzer'
import {PlayerScanner} from './player-scanner'
import {browserMessaging} from '../infrastructure/browser/browser-messaging'
import {browserStorage} from '../infrastructure/browser/browser-storage'
import type {ExecutionContext} from '../domain/audio/execution-context'
import {ContentTranscriptionController} from './transcription-controller'
import {
  diagnosticError,
  diagnosticInfo,
  initializeDiagnostics,
  startDiagnosticSpan,
  adoptDiagnosticTrace,
} from '../shared/diagnostics'

let playerSequence = 0

export default function initial() {
  initializeDiagnostics('content')
  const adapter = getPlayerAdapter(location.hostname)
  if (!adapter) return () => {}

  const transcription = new ContentTranscriptionController()
  const scanner = new PlayerScanner(adapter, (player) => {
    const context: ExecutionContext = {tabId: null, frameId: 0}
    const playerId = `player-${Date.now()}-${playerSequence++}`
    diagnosticInfo('player.detected', {
      playerId,
      durationMs: player.durationMs,
      mediaElements: player.root.querySelectorAll('audio,video').length,
    })

    let tornDown = false
    const registration = resolvePlayerSource(player.root).then((sourceUrl) => {
      if (tornDown || !player.root.isConnected) return
      diagnosticInfo('player.source.resolved', {playerId, resolved: Boolean(sourceUrl)})
      return browserMessaging.sendPlayerRegistration({
        playerId,
        durationMs: player.durationMs,
        sourceUrl,
        context,
      })
    })
      .catch((error) => diagnosticError('player.registration.failed', error, {playerId}))

    let pendingDownload: Promise<void> | null = null
    const detach = transcription.attachPlayer(playerId, player, () => {
      const span = startDiagnosticSpan('download.operation', {playerId}, true)
      adoptDiagnosticTrace(playerId, span.trace)
      pendingDownload = registration.then(() => browserMessaging
        .sendPlayerRegistration({playerId, durationMs: player.durationMs, context}))
        .catch((error: unknown) => {
          diagnosticError('download.player-registration.failed', error, {playerId})
        })
        .then(() => browserStorage.getSettings())
        .then((settings) => {
          diagnosticInfo('download.button.clicked', {playerId, context})
          diagnosticInfo('download.player-registration.refreshed', {
            playerId,
            durationMs: player.durationMs,
          })
          diagnosticInfo('download.settings', {playerId, downloadFormat: settings.downloadFormat})
          return browserMessaging.requestDownload(playerId, context, settings.downloadFormat)
        })
        .catch((error: unknown) => {
          diagnosticError('download.settings.failed', error, {playerId})
          return browserMessaging.requestDownload(playerId, context, 'original')
        })
        .then((result) => {
          diagnosticInfo('download.result', {playerId, result})
          if (!result.success) {
            span.fail(result.error)
            throw new Error(result.error ?? 'Download failed.')
          }
          span.end()
        })
      return pendingDownload
    })
    return () => {
      tornDown = true
      diagnosticInfo('player.removed', {playerId, durationMs: player.durationMs})
      detach()
      const remove = () => browserMessaging.sendPlayerRemoval(playerId, context)
      if (pendingDownload) void pendingDownload.then(remove, remove)
      else remove()
    }
  })
  const blobAudioSource = new BlobAudioSource((candidate) => {
    browserMessaging.sendAudioCandidateToBackground(candidate)
  }, (url) => {
    chrome.runtime.sendMessage({type: 'audio.revoked', url}, () => void chrome.runtime.lastError)
  })
  let unsubscribeNetworkCandidates = () => {}
  let unsubscribeBlobDownloads = () => {}
  let unsubscribeConvertedDownloads = () => {}

  const pipeline: ContentPipeline = {
    start: () => {
      blobAudioSource.start()
      scanner.start()
      unsubscribeNetworkCandidates = browserMessaging.subscribeToAudioCandidates((candidate) => {
        if (candidate.source !== 'network' || candidate.durationMs > 0) return

        void resolveAudioDuration(candidate)
          .then((resolvedCandidate) => {
            browserMessaging.sendAudioCandidateToBackground(resolvedCandidate)
          })
          .catch(() => {})
      })
      unsubscribeBlobDownloads = browserMessaging.subscribeToBlobDownloads((message) => {
        return downloadBlobUrl(message.url, message.filename)
          .then(() => ({success: true}))
          .catch((error: unknown) => {
            diagnosticError('download.blob.failed', error, {url: message.url})
            return {
              success: false,
              error: error instanceof Error ? error.message : 'Download failed.',
            }
          })
      })
      unsubscribeConvertedDownloads = browserMessaging.subscribeToConvertedDownloads((message) => {
        return downloadAsWav(message.url, message.filename)
          .then(() => ({success: true}))
          .catch((error: unknown) => {
            diagnosticError('download.wav.failed', error, {
              url: message.url,
              filename: message.filename,
            })
            return {
              success: false,
              error: error instanceof Error ? error.message : 'WAV conversion failed.',
            }
          })
      })
    },
    stop: () => {
      scanner.stop()
      transcription.cancel()
      blobAudioSource.stop()
      unsubscribeNetworkCandidates()
      unsubscribeNetworkCandidates = () => {}
      unsubscribeBlobDownloads()
      unsubscribeBlobDownloads = () => {}
      unsubscribeConvertedDownloads()
      unsubscribeConvertedDownloads = () => {}
    },
    removeInjectedUi: () => scanner.removeInjectedUi(),
  }

  const stop = startContentLifecycle(pipeline)
  return () => {
    stop()
    transcription.dispose()
  }
}
