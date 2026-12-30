import {
  startContentLifecycle,
  type ContentPipeline,
} from './content-lifecycle'
import {getPlayerAdapter} from './dom/get-player-adapter'
import {BlobAudioSource} from './media/blob-audio-source'
import {downloadBlobUrl} from './media/blob-downloader'
import {downloadAsWav} from './media/audio-converter'
import {resolveAudioDuration} from './media/audio-analyzer'
import {PlayerScanner} from './player-scanner'
import {browserMessaging} from '../infrastructure/browser/browser-messaging'
import {browserStorage} from '../infrastructure/browser/browser-storage'
import type {ExecutionContext} from '../domain/audio/execution-context'
import {injectVoiceActions} from './ui/transcription-panel'
import {TranscriptionRuntimeClient} from '../infrastructure/browser/transcription-runtime-client'
import {transcriptionSettings} from '../infrastructure/browser/transcription-settings'
import {resolvePlayerAudio} from '../infrastructure/browser/browser-audio-resolver'
import {readAudio} from '../infrastructure/audio/audio-reader'
import {isRuntimeCommand} from '../messaging/transcription-messages'
import {
  diagnosticError,
  diagnosticInfo,
  setDiagnosticsEnabled,
} from '../shared/diagnostics'

let playerSequence = 0

export default function initial() {
  const adapter = getPlayerAdapter(location.hostname)
  if (!adapter) return () => {}

  const runtime = new TranscriptionRuntimeClient()
  let active: {id: string; ui: ReturnType<typeof injectVoiceActions>} | null = null
  let generation = 0
  let reading: AbortController | null = null
  const unsubscribeRuntime = runtime.subscribe(snapshot => active?.ui.update(snapshot))
  const connectModels = (port: chrome.runtime.Port) => {
    if (port.name !== 'transcription-models' || port.sender?.id !== chrome.runtime.id) return
    const unsubscribe = runtime.subscribe(snapshot => {
      try {port.postMessage({snapshot})} catch {unsubscribe()}
    })
    const onCommand = (message: unknown) => {
      if (!isRuntimeCommand(message) || !['snapshot', 'install', 'remove', 'cancel-install'].includes(message.type)) return
      // Popup model downloads must never resume a private transcription implicitly.
      const command = message.type === 'install' ? {...message, resume: false} : message
      void runtime.command(command).catch(error => {
        try {port.postMessage({error: error instanceof Error ? error.message : 'Operation failed.'})} catch {}
      })
    }
    port.onMessage.addListener(onCommand)
    port.onDisconnect.addListener(() => {unsubscribe(); port.onMessage.removeListener(onCommand)})
    void runtime.command({type: 'snapshot'}).catch(error => {
      try {port.postMessage({error: error instanceof Error ? error.message : 'Could not load models.'})} catch {}
    })
  }
  chrome.runtime.onConnect.addListener(connectModels)
  const scanner = new PlayerScanner(adapter, (player) => {
    const context: ExecutionContext = {tabId: null, frameId: 0}
    const playerId = `player-${Date.now()}-${playerSequence++}`

    void browserMessaging.sendPlayerRegistration({
      playerId,
      durationMs: player.durationMs,
      context,
    })

    const ui = injectVoiceActions(player.injectionTarget, () => {
      return browserMessaging
        .sendPlayerRegistration({playerId, durationMs: player.durationMs, context})
        .catch((error: unknown) => {
          diagnosticError('download.player-registration.failed', error, {playerId})
        })
        .then(() => browserStorage.getSettings())
        .then((settings) => {
          setDiagnosticsEnabled(settings.diagnostics)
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
          if (!result.success) throw new Error(result.error ?? 'Download failed.')
        })
    }, {
      async start(language) {
        if (active?.id !== playerId) active?.ui.hide()
        const current = ++generation
        reading?.abort()
        reading = new AbortController()
        active = {id: playerId, ui}
        await runtime.command({type: 'release'})
        const url = await resolvePlayerAudio(playerId, player.root)
        const audio = url.startsWith('blob:') ? await readAudio(url, reading.signal) : url
        if (generation !== current || !player.root.isConnected) return
        await runtime.command({type: 'prepare', audio, language})
      },
      command: command => runtime.command(command),
      close() {
        if (active?.id !== playerId) return
        generation++; reading?.abort(); active = null
        void runtime.command({type: 'release'}).catch(() => {})
      },
    })
    void transcriptionSettings.getLanguage().then(language => ui.setLanguage(language)).catch(() => {})
    return () => {
      if (active?.id === playerId) {
        generation++; reading?.abort(); active = null
        void runtime.command({type: 'release'}).catch(() => {})
      }
      ui.dispose()
    }
  })
  const blobAudioSource = new BlobAudioSource((candidate) => {
    browserMessaging.sendAudioCandidateToBackground(candidate)
  })
  let unsubscribeNetworkCandidates = () => {}
  let unsubscribeBlobDownloads = () => {}
  let unsubscribeConvertedDownloads = () => {}

  const pipeline: ContentPipeline = {
    start: () => {
      scanner.start()
      blobAudioSource.start()
      unsubscribeNetworkCandidates = browserMessaging.subscribeToAudioCandidates(
        (candidate) => {
          if (candidate.source !== 'network' || candidate.durationMs > 0) return

          void resolveAudioDuration(candidate)
            .then((resolvedCandidate) => {
              browserMessaging.sendAudioCandidateToBackground(resolvedCandidate)
            })
            .catch(() => {})
        }
      )
      unsubscribeBlobDownloads = browserMessaging.subscribeToBlobDownloads(
        (message) => {
          return downloadBlobUrl(message.url, message.filename)
            .then(() => ({success: true}))
            .catch((error: unknown) => {
              diagnosticError('download.blob.failed', error, {url: message.url})
              return {success: false, error: error instanceof Error ? error.message : 'Download failed.'}
            })
        }
      )
      unsubscribeConvertedDownloads = browserMessaging.subscribeToConvertedDownloads(
        (message) => {
          return downloadAsWav(message.url, message.filename)
            .then(() => ({success: true}))
            .catch((error: unknown) => {
              diagnosticError('download.wav.failed', error, {url: message.url, filename: message.filename})
              return {success: false, error: error instanceof Error ? error.message : 'WAV conversion failed.'}
            })
        }
      )
    },
    stop: () => {
      scanner.stop()
      generation++; reading?.abort(); active = null
      void runtime.command({type: 'release'}).catch(() => {})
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
    stop(); unsubscribeRuntime(); runtime.dispose()
    chrome.runtime.onConnect.removeListener(connectModels)
  }
}
