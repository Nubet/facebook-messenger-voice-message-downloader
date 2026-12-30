import type {ModelLock} from '../../application/models/model-lock'
import {MODEL_REVISION} from '../../domain/models/catalog'

export class BrowserModelLock implements ModelLock {
  run<T>(id: string, operation: () => Promise<T>, signal?: AbortSignal): Promise<T> {
    return navigator.locks.request(`model:${MODEL_REVISION}:${id}`, {signal}, operation)
  }
}
