import {MODELS, MODEL_REVISION} from '../../domain/models/catalog'
import type {ModelRepository} from '../../domain/models/model-repository'
import type {ModelTask} from '../../messaging/transcription-messages'

export class ModelManager {
  private abort: AbortController | null = null
  constructor(private repository: ModelRepository, private emit: (task: ModelTask) => void,
    private changed: () => Promise<void>) {}
  get busy() {return this.abort !== null}
  cancel() {this.abort?.abort()}
  async install(ids: string[]) {
    if (this.busy) throw new Error('A model download is already running.')
    const controller = new AbortController()
    this.abort = controller
    try {
      for (const id of new Set(ids)) {
        const model = MODELS.find(item => item.id === id)
        if (!model) throw new Error('Unknown language model.')
        this.emit({status: 'downloading', id, received: 0, total: model.bytes})
        // Serialize installation across tabs; a waiting tab reuses the first completed download.
        await navigator.locks.request(`model:${MODEL_REVISION}:${id}`, {signal: controller.signal}, async () => {
          if ((await this.repository.list()).some(item => item.id === id)) return
          await this.repository.install(model, controller.signal,
            received => this.emit({status: 'downloading', id, received, total: model.bytes}))
        })
        await this.changed()
      }
      controller.signal.throwIfAborted()
      this.emit({status: 'idle'})
      return true
    } catch (error) {
      this.emit(controller.signal.aborted ? {status: 'idle'} : {status: 'error', message: error instanceof Error ? error.message : 'Model download failed.'})
      return false
    } finally {this.abort = null}
  }
  async remove(id: string) {
    if (this.busy) throw new Error('Wait for the current model download to finish, or cancel it.')
    await navigator.locks.request(`model:${MODEL_REVISION}:${id}`, async () => {await this.repository.remove(id)})
    await this.changed()
  }
}
