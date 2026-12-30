import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'
import {RuntimeController} from './runtime-controller'
const mocks = vi.hoisted(() => ({list: vi.fn(), install: vi.fn()}))
vi.mock('../infrastructure/models/indexeddb-model-repository', () => ({
  IndexedDbModelRepository: class {list = mocks.list},
}))
vi.mock('../application/models/model-manager', () => ({
  ModelManager: class {install = mocks.install; cancel() {}},
}))
beforeEach(() => {
  vi.stubGlobal('BroadcastChannel', class {postMessage() {}; close() {}})
  mocks.list.mockReset()
  mocks.install.mockReset()
})
afterEach(() => vi.unstubAllGlobals())
describe('model storage recovery', () => {
  it('clears only the recovered storage error after retry', async () => {
    mocks.list.mockRejectedValueOnce(new Error('storage unavailable')).mockResolvedValue([])
    const runtime = new RuntimeController()
    await vi.waitFor(() => expect(runtime.getSnapshot().modelTask.status).toBe('error'))
    await runtime.command({type: 'snapshot'})
    expect(runtime.getSnapshot().modelsLoaded).toBe(true)
    expect(runtime.getSnapshot().modelTask.status).toBe('idle')
    runtime.dispose()
  })
  it('preserves a download error when a later snapshot succeeds', async () => {
    mocks.list.mockRejectedValueOnce(new Error('storage unavailable')).mockResolvedValue([])
    mocks.install.mockRejectedValue(new Error('download failed'))
    const runtime = new RuntimeController()
    await vi.waitFor(() => expect(runtime.getSnapshot().modelTask.status).toBe('error'))
    await runtime.command({type: 'install', ids: [], resume: false})
    await vi.waitFor(() => expect(runtime.getSnapshot().modelTask).toEqual({status: 'error', message: 'download failed'}))
    await runtime.command({type: 'snapshot'})
    expect(runtime.getSnapshot().modelTask).toEqual({status: 'error', message: 'download failed'})
    runtime.dispose()
  })
})
