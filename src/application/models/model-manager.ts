import {MODELS} from '../../domain/models/catalog'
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
      for (const id of new Set(ids)) {
        const model = MODELS.find((item) => item.id === id)
        if (!model) throw new Error('Unknown language model.')
        this.emit({status: 'downloading', id, received: 0, total: model.bytes})
        // Serialize installation across tabs; a waiting tab reuses the first completed download.
        await this.lock.run(
          id,
          async () => {
            if ((await this.repository.list()).some((item) => item.id === id)) return
            let lastUpdate = 0
            await this.repository.install(model, controller.signal, (received) => {
              if (Date.now() - lastUpdate < 150 && received !== model.bytes) return
              lastUpdate = Date.now()
              this.emit({status: 'downloading', id, received, total: model.bytes})
            })
          },
          controller.signal
        )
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
              message: error instanceof Error ? error.message : 'Model download failed.',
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
      await this.repository.remove(id)
    })
    await this.changed()
  }
}
