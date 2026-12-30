import {MODELS, LANGUAGE_MODELS, SPEECH_MODEL} from '../../domain/models/catalog'
import type {ModelRepository} from '../../domain/models/model-repository'
import type {ModelTask} from '../../domain/models/model-task'
import type {ModelLock} from './model-lock'

export class ModelManager {
  private abort: AbortController | null = null
  constructor(
    private repository: ModelRepository,
    private lock: ModelLock,
    private emit: (task: ModelTask) => void,
    private changed: () => Promise<void>
  ) {}
  get busy() {
    return this.abort !== null
  }
  cancel() {
    this.abort?.abort()
  }
  async install(ids: string[]) {
    if (this.busy) throw new Error('A model download is already running.')
    const controller = new AbortController()
    this.abort = controller
    try {
      const installed = await this.repository.list()
      const requested = [...new Set(ids)].map((id) => {
        const model = MODELS.find((item) => item.id === id)
        if (!model) throw new Error('Unknown language model.')
        return model
      }).filter((model) => !installed.some((item) => item.id === model.id))
      const total = requested.reduce((sum, model) => sum + model.bytes, 0)
      let completed = 0
      for (const [index, model] of requested.entries()) {
        controller.signal.throwIfAborted()
        const id = model.id
        const progress = (received: number) => this.emit({
          status: 'downloading', id, received: completed + Math.min(received, model.bytes),
          total, fileIndex: index + 1, fileCount: requested.length,
        })
        progress(0)
        // Serialize installation across tabs; a waiting tab reuses the first completed download.
        await this.lock.run(
          id,
          async () => {
            if ((await this.repository.list()).some((item) => item.id === id)) return
            let lastUpdate = 0
            await this.repository.install(model, controller.signal, (received) => {
              if (Date.now() - lastUpdate < 150 && received !== model.bytes) return
              lastUpdate = Date.now()
              progress(received)
            })
          },
          controller.signal
        )
        completed += model.bytes
        await this.changed()
      }
      controller.signal.throwIfAborted()
      this.emit({status: 'idle'})
      return true
    } catch (error) {
      this.emit(
        controller.signal.aborted
          ? {status: 'idle'}
          : {
              status: 'error',
              message: error instanceof TypeError
                ? 'Could not download language files. Check your connection and retry.'
                : error instanceof Error ? error.message : 'Model download failed. Try again.',
            }
      )
      return false
    } finally {
      this.abort = null
    }
  }
  async remove(id: string) {
    if (this.busy) throw new Error('Wait for the current model download to finish, or cancel it.')
    await this.lock.run(id, async () => {
      if (id === SPEECH_MODEL.id) {
        const installed = await this.repository.list()
        if (installed.some((item) => LANGUAGE_MODELS.some((model) => model.id === item.id)))
          throw new Error('Remove downloaded languages before removing shared speech files.')
      }
      await this.repository.remove(id)
    })
    await this.changed()
  }
}
