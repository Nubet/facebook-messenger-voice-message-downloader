import {MODEL_BASE_URL, MODEL_REVISION, type ModelDescriptor} from '../../domain/models/catalog'
import type {InstalledModel, ModelRepository} from '../../domain/models/model-repository'

type StoredModel = InstalledModel & {data: ArrayBuffer}
const DATABASE = 'voice-message-models'

function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DATABASE, 2)
    request.onupgradeneeded = (event) => {
      const metadata = request.result.createObjectStore('metadata', {keyPath: 'id'})
      if (event.oldVersion === 0) request.result.createObjectStore('models', {keyPath: 'id'})
      else {
        const cursor = request.transaction!.objectStore('models').openCursor()
        cursor.onsuccess = () => {
          const item = cursor.result
          if (!item) return
          const {id, revision, bytes} = item.value as StoredModel
          metadata.put({id, revision, bytes})
          item.continue()
        }
      }
    }
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(new Error('Could not open local model storage.'))
  })
}

async function transaction<T>(
  mode: IDBTransactionMode,
  operation: (store: IDBObjectStore, metadata: IDBObjectStore) => IDBRequest<T>
): Promise<T> {
  const database = await openDatabase()
  return new Promise((resolve, reject) => {
    const tx = database.transaction(['models', 'metadata'], mode)
    const request = operation(tx.objectStore('models'), tx.objectStore('metadata'))
    tx.oncomplete = () => {
      database.close()
      resolve(request.result)
    }
    tx.onabort = tx.onerror = () => {
      database.close()
      reject(
        new Error(
          tx.error?.name === 'QuotaExceededError'
            ? 'Not enough local storage. Remove a model and try again.'
            : 'Could not save local models.'
        )
      )
    }
  })
}

/** Git's pinned blob digest verifies the exact upstream compressed asset. */
export async function verifyModel(bytes: ArrayBuffer, model: ModelDescriptor) {
  if (bytes.byteLength !== model.bytes)
    throw new Error('Model download is incomplete. Please retry.')
  const header = new TextEncoder().encode(`blob ${bytes.byteLength}\0`)
  const input = new Uint8Array(header.length + bytes.byteLength)
  input.set(header)
  input.set(new Uint8Array(bytes), header.length)
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-1', input))
  const actual = Array.from(digest, (value) => value.toString(16).padStart(2, '0')).join('')
  if (actual !== model.gitBlob) throw new Error('Model verification failed. Please retry.')
}

export class IndexedDbModelRepository implements ModelRepository {
  constructor(private readonly onRepair: () => Promise<void> = async () => {}) {}
  async list() {
    const records: InstalledModel[] = await transaction('readonly', (_store, metadata) =>
      metadata.getAll()
    )
    return records
      .filter((record) => record.revision === MODEL_REVISION)
      .map(({id, revision, bytes}) => ({id, revision, bytes}))
  }
  async read(model: ModelDescriptor) {
    const record: StoredModel | undefined = await transaction('readonly', (store) =>
      store.get(model.id)
    )
    if (!record || record.revision !== MODEL_REVISION) return null
    try {
      await verifyModel(record.data, model)
    } catch {
      await this.remove(model.id)
      await this.onRepair()
      throw new Error('The stored model was damaged and removed. Retry to download it again.')
    }
    const bytes = new Uint8Array(record.data)
    if (bytes[0] !== 0x1f || bytes[1] !== 0x8b) return record.data
    return new Response(
      new Blob([record.data]).stream().pipeThrough(new DecompressionStream('gzip'))
    ).arrayBuffer()
  }
  async install(model: ModelDescriptor, signal: AbortSignal, progress: (received: number) => void) {
    const response = await fetch(MODEL_BASE_URL + model.path, {
      signal,
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
    })
    if (!response.ok || !response.body)
      throw new Error('Could not download model. Check your connection and retry.')
    const reader = response.body.getReader()
    const chunks: Uint8Array<ArrayBuffer>[] = []
    let received = 0
    try {
      while (true) {
        const {done, value} = await reader.read()
        if (done) break
        received += value.byteLength
        if (received > model.bytes) throw new Error('Unexpected model size.')
        chunks.push(value)
        progress(received)
      }
    } finally {
      await reader.cancel().catch(() => {})
      reader.releaseLock()
    }
    signal.throwIfAborted()
    const data = await new Blob(chunks).arrayBuffer()
    await verifyModel(data, model)
    signal.throwIfAborted()
    await transaction('readwrite', (store, metadata) => {
      const record = {id: model.id, revision: MODEL_REVISION, bytes: data.byteLength}
      metadata.put(record)
      return store.put({...record, data} satisfies StoredModel)
    })
  }
  async remove(id: string) {
    await transaction('readwrite', (store, metadata) => {
      metadata.delete(id)
      return store.delete(id)
    })
  }
}
