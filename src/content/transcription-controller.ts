import type {DetectedPlayer} from '../domain/player/detected-player'
import {TranscriptionRuntimeClient} from '../infrastructure/browser/transcription-runtime-client'
import {transcriptionSettings} from '../infrastructure/browser/transcription-settings'
import {resolvePlayerAudio} from '../infrastructure/browser/browser-audio-resolver'
import {readAudio} from '../infrastructure/audio/audio-reader'
import {isRuntimeCommand} from '../messaging/transcription-messages'
import {injectVoiceActions} from './ui/transcription-panel'
import {diagnosticInfo, startDiagnosticSpan, adoptDiagnosticTrace} from '../shared/diagnostics'
import {TranscriptCache} from '../application/transcription/transcript-cache'

/** Owns the active player and its UI; browser/runtime details stay outside the use case. */
export class ContentTranscriptionController {
  private runtime = new TranscriptionRuntimeClient()
  private active: {id: string; ui: ReturnType<typeof injectVoiceActions> | null; source?: string} | null = null
  private transcripts = new TranscriptCache()
  private generation = 0
  private reading: AbortController | null = null
  private unsubscribe = this.runtime.subscribe((snapshot) => {
    if (snapshot.transcription.status === 'done' && this.active?.source)
      this.transcripts.set(this.active.source, snapshot.transcription.result)
    this.active?.ui?.update(snapshot)
  })

  constructor() {
    chrome.runtime.onConnect.addListener(this.connectModels)
  }

  private connectModels = (port: chrome.runtime.Port) => {
    if (port.name !== 'transcription-models' || port.sender?.id !== chrome.runtime.id) return
    const unsubscribe = this.runtime.subscribe((snapshot) => {
      try {
        port.postMessage({snapshot})
      } catch {
        /* Popup was closed. */
      }
    })
    const report = (error: unknown) => {
      try {
        port.postMessage({error: error instanceof Error ? error.message : 'Operation failed.'})
      } catch {
        /* Popup was closed. */
      }
    }
    const onCommand = (message: unknown) => {
      if (
        !isRuntimeCommand(message) ||
        !['snapshot', 'install', 'remove', 'cancel-install'].includes(message.type)
      )
        return
      const command = message.type === 'install' ? {...message, resume: false} : message
      void this.runtime.command(command).catch(report)
    }
    port.onMessage.addListener(onCommand)
    port.onDisconnect.addListener(() => {
      unsubscribe()
      port.onMessage.removeListener(onCommand)
    })
    void this.runtime.command({type: 'snapshot'}).catch(report)
  }

  attachPlayer(playerId: string, player: DetectedPlayer, download: () => Promise<void>) {
    const ui = injectVoiceActions(player.injectionTarget, download, {
      start: async (language, reuse) => {
        const span = startDiagnosticSpan(
          'transcription.prepare',
          {
            playerId,
            language,
            durationMs: player.durationMs,
          },
          true
        )
        adoptDiagnosticTrace(playerId, span.trace)
        try {
          if (player.durationMs > 600_000)
            throw new Error('Transcription supports voice messages up to 10 minutes.')
          if (this.active?.id !== playerId) this.active?.ui?.hide()
          const generation = ++this.generation
          this.reading?.abort()
          const abort = new AbortController()
          this.reading = abort
          this.active = {id: playerId, ui}
          await this.runtime.command({type: 'release'})
          abort.signal.throwIfAborted()
          const url = await resolvePlayerAudio(playerId, player.root, player.durationMs)
          abort.signal.throwIfAborted()
          const cached = this.transcripts.get(url)
          if (this.active?.id === playerId) this.active.source = url
          if (reuse && cached && (language === 'auto' || cached.language === language)) {
            span.end()
            return cached
          }
          const audio = url.startsWith('blob:') ? await readAudio(url, abort.signal) : url
          if (this.generation !== generation || !player.root.isConnected) {
            span.end()
            return
          }
          await this.runtime.command({type: 'prepare', audio, language, trace: span.trace})
          span.end()
        } catch (error) {
          span.fail(error)
          throw error
        }
      },
      command: (command) => this.runtime.command(command),
      cancel: () => {
        if (this.active?.id === playerId) this.cancel()
      },
    })
    const refreshLanguage = () => {
      void transcriptionSettings.getLanguage().then((language) => ui.setLanguage(language)).catch(() => {})
    }
    refreshLanguage()
    const unsubscribeLanguage = transcriptionSettings.subscribe(refreshLanguage)
    return () => {
      unsubscribeLanguage()
      if (this.active?.id === playerId) this.active.ui = null
      ui.dispose()
    }
  }

  cancel() {
    diagnosticInfo('transcription.cancel', {playerId: this.active?.id})
    this.generation++
    this.reading?.abort()
    this.active = null
    if (this.runtime.started) void this.runtime.command({type: 'release'}).catch(() => {})
  }
  dispose() {
    this.reading?.abort()
    this.generation++
    this.active = null
    this.transcripts.clear()
    this.unsubscribe()
    this.runtime.dispose()
    chrome.runtime.onConnect.removeListener(this.connectModels)
  }
}
