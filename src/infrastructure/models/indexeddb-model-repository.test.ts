import 'fake-indexeddb/auto'
import {afterEach, describe, expect, it, vi} from 'vitest'
import {createHash} from 'node:crypto'
import {IndexedDbModelRepository, verifyModel} from './indexeddb-model-repository'
import {MODEL_REVISION, type ModelDescriptor} from '../../domain/models/catalog'

const bytes = new TextEncoder().encode('test model').buffer
const descriptor: ModelDescriptor = {
  id: 'test-model',
  name: 'Test',
  languages: ['en'],
  path: 'models/test',
  bytes: bytes.byteLength,
  gitBlob: createHash('sha1')
    .update(`blob ${bytes.byteLength}\0`)
    .update(Buffer.from(bytes))
    .digest('hex'),
}
afterEach(() => vi.unstubAllGlobals())

describe('local model storage', () => {
  it('rejects truncated or modified downloads', async () => {
    await expect(verifyModel(bytes.slice(1), descriptor)).rejects.toThrow('incomplete')
    const changed = bytes.slice(0)
    new Uint8Array(changed)[0] = 0
    await expect(verifyModel(changed, descriptor)).rejects.toThrow('verification failed')
  })
  it('publishes metadata only after a verified download and removes data with metadata', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(bytes))
    )
    const repository = new IndexedDbModelRepository()
    await repository.install(descriptor, new AbortController().signal, () => {})
    expect(await repository.list()).toContainEqual({
      id: descriptor.id,
      bytes: descriptor.bytes,
      revision: MODEL_REVISION,
    })
    expect(await repository.read(descriptor)).toEqual(bytes)
    await repository.remove(descriptor.id)
    expect(await repository.read(descriptor)).toBeNull()
    expect(await repository.list()).not.toContainEqual(expect.objectContaining({id: descriptor.id}))
  })
  it('does not install a corrupt model', async () => {
    const corrupt = bytes.slice(0)
    new Uint8Array(corrupt)[0] = 0
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(corrupt))
    )
    const repository = new IndexedDbModelRepository()
    await expect(
      repository.install(descriptor, new AbortController().signal, () => {})
    ).rejects.toThrow('verification failed')
    expect(await repository.read(descriptor)).toBeNull()
  })
  it('does not install after cancellation', async () => {
    const controller = new AbortController()
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        controller.abort()
        return new Response(bytes)
      })
    )
    const repository = new IndexedDbModelRepository()
    await expect(repository.install(descriptor, controller.signal, () => {})).rejects.toMatchObject(
      {name: 'AbortError'}
    )
    expect(await repository.read(descriptor)).toBeNull()
  })
})
