import {TranscriptionService} from '../application/transcription/transcription-service'
import {ModelManager} from '../application/models/model-manager'
import {IndexedDbModelRepository} from '../infrastructure/models/indexeddb-model-repository'
import {TinyAsrEngine} from '../infrastructure/tinyasr/tinyasr-engine'
import {BrowserModelLock} from '../infrastructure/browser/browser-model-lock'
import {diagnosticInfo, diagnosticError, adoptDiagnosticTrace} from '../shared/diagnostics'
import {prepareTranscriptionAudio, readAudio} from '../infrastructure/audio/audio-reader'
import {
  INITIAL_RUNTIME,
  type RuntimeCommand,
  type RuntimeSnapshot,
} from '../messaging/transcription-messages'

export class RuntimeController {
  private snapshot: RuntimeSnapshot = INITIAL_RUNTIME
  private storageError: RuntimeSnapshot['modelTask'] | null = null
  private listeners = new Set<(snapshot: RuntimeSnapshot) => void>()
  private repository = new IndexedDbModelRepository(() => this.refreshModels())
  private service = new TranscriptionService(
    this.repository,
    new TinyAsrEngine(),
    (transcription) => this.update({transcription})
  )
  private manager = new ModelManager(
    this.repository,
    new BrowserModelLock(),
    (modelTask) => this.update({modelTask}),
    () => this.refreshModels()
  )
  private preparing: AbortController | null = null
  private generation = 0
  private idleTimer: ReturnType<typeof setTimeout> | null = null
  private changes = new BroadcastChannel('voice-model-changes')
  private disposed = false

  constructor() {
    this.changes.onmessage = () => {
      void this.refreshModels(false).catch(() =>
        this.reportStorageError('Could not refresh local models.')
      )
    }
    void this.refreshModels().catch(() =>
      this.reportStorageError('Could not open local model storage.')
    )
  }
  getSnapshot = () => this.snapshot
  subscribe = (listener: (snapshot: RuntimeSnapshot) => void) => {
    this.listeners.add(listener)
    listener(this.snapshot)
    return () => {
      this.listeners.delete(listener)
    }
  }
  private update(patch: Partial<RuntimeSnapshot>) {
    if (this.disposed) return
    this.snapshot = {...this.snapshot, ...patch}
    if (patch.transcription)
      diagnosticInfo('transcription.state', {
        status: patch.transcription.status,
        label: patch.transcription.status === 'working' ? patch.transcription.label : undefined,
        error: patch.transcription.status === 'error' ? patch.transcription.message : undefined,
      })
    if (patch.modelTask) diagnosticInfo('models.state', {task: patch.modelTask})
    this.listeners.forEach((listener) => listener(this.snapshot))
    if ((patch.transcription || patch.modelTask?.status === 'downloading') && this.idleTimer) {
      clearTimeout(this.idleTimer)
      this.idleTimer = null
    }
    if (
      this.snapshot.modelTask.status !== 'downloading' &&
      (patch.transcription || patch.modelTask) &&
      ['done', 'error', 'model-required', 'language-required'].includes(this.snapshot.transcription.status)
    ) {
      if (this.idleTimer) clearTimeout(this.idleTimer)
      // Pending setup retains audio briefly; no audio or transcript is written to disk.
      this.idleTimer = setTimeout(() => {
        this.service.forgetAudio()
        if (this.snapshot.transcription.status !== 'done')
          this.update({
            transcription: {
              status: 'error',
              message: 'Audio expired from memory. Select Retry to read the voice message again.',
            },
          })
      }, 10 * 60_000)
    }
  }
  private reportStorageError(message: string) {
    this.storageError = {status: 'error', message}
    this.update({modelTask: this.storageError})
  }
  private async refreshModels(broadcast = true) {
    const installed = await this.repository.list()
    if (this.disposed) return
    const recovered = this.storageError !== null && this.snapshot.modelTask === this.storageError
    this.storageError = null
    this.update({installed, modelsLoaded: true, ...(recovered ? {modelTask: {status: 'idle'} as const} : {})})
    if (broadcast) this.changes.postMessage('changed')
  }
  async command(command: RuntimeCommand): Promise<void> {
    switch (command.type) {
      case 'snapshot':
        await this.refreshModels(false)
        return
      case 'prepare': {
        adoptDiagnosticTrace('runtime', command.trace)
        diagnosticInfo('runtime.prepare', {
          language: command.language,
          source: typeof command.audio === 'string' ? 'network' : 'buffer',
          bytes: typeof command.audio === 'string' ? undefined : command.audio.byteLength,
        })
        this.preparing?.abort()
        this.service.release()
        const generation = ++this.generation
        const abort = new AbortController()
        this.preparing = abort
        this.update({transcription: {status: 'working', label: 'Preparing audio…'}})
        // Return immediately so a separate cancel command can interrupt the work.
        void (async () => {
          try {
            const bytes =
              typeof command.audio === 'string'
                ? await readAudio(command.audio, abort.signal)
                : command.audio
            const pcm = await prepareTranscriptionAudio(bytes)
            if (generation !== this.generation || abort.signal.aborted) return
            this.service.setAudio(pcm)
            await this.service.run(command.language)
          } catch (error) {
            diagnosticError('runtime.prepare.failed', error, {aborted: abort.signal.aborted})
            if (!abort.signal.aborted)
              this.update({
                transcription: {
                  status: 'error',
                  message:
                    error instanceof Error ? error.message : 'Could not read this voice message.',
                },
              })
          }
        })()
        return
      }
      case 'run':
        void this.service.run(command.language)
        return
      case 'release':
      case 'cancel':
        this.generation++
        this.preparing?.abort()
        this.service.release()
        if (this.snapshot.modelTask.status === 'error') this.update({modelTask: {status: 'idle'}})
        if (this.idleTimer) clearTimeout(this.idleTimer)
        return
      case 'install': {
        const generation = this.generation
        void this.manager
          .install(command.ids)
          .then((installed) => {
            if (installed && command.resume && generation === this.generation)
              void (command.language ? this.service.run(command.language) : this.service.resume())
          })
          .catch((error) =>
            this.update({
              modelTask: {
                status: 'error',
                message: error instanceof Error ? error.message : 'Model download failed.',
              },
            })
          )
        return
      }
      case 'cancel-install':
        this.manager.cancel()
        return
      case 'remove':
        await this.manager.remove(command.id)
        return
    }
  }
  dispose() {
    this.disposed = true
    this.generation++
    this.preparing?.abort()
    this.service.release()
    this.manager.cancel()
    if (this.idleTimer) clearTimeout(this.idleTimer)
    this.changes.close()
    this.listeners.clear()
  }
}
