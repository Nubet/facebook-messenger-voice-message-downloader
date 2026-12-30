import {runInNewContext} from 'node:vm'
import {afterEach, describe, expect, it, vi} from 'vitest'
import {BlobAudioSource} from './blob-audio-source'

afterEach(() => vi.unstubAllGlobals())

describe('page-owned Blob audio', () => {
  it('accepts ArrayBuffers from another realm and releases owned URLs', async () => {
    let receive: (event: unknown) => void = () => {}
    const page = {
      postMessage: vi.fn(),
      addEventListener: vi.fn((_name, listener) => {
        receive = listener
      }),
      removeEventListener: vi.fn(),
    }
    vi.stubGlobal('window', page)
    const onCandidate = vi.fn()
    const source = new BlobAudioSource(onCandidate)
    source.start()
    const blobData: unknown = runInNewContext('new ArrayBuffer(16)')
    expect(blobData instanceof ArrayBuffer).toBe(false)
    const data = {
      source: 'VOICE_MESSAGE_DOWNLOADER',
      type: 'audio.blob-detected',
      blobUrl: 'blob:https://www.messenger.com/example',
      blobType: 'audio/wav',
      durationMs: 2000,
      blobData,
    }
    receive({source: page, data})
    await vi.waitFor(() => expect(onCandidate).toHaveBeenCalledOnce())
    expect(onCandidate.mock.calls[0][0].contentHash).toMatch(/^[a-f0-9]{64}$/)
    const url = onCandidate.mock.calls[0][0].url
    await expect(fetch(url)).resolves.toBeInstanceOf(Response)
    // A forged ArrayBuffer label cannot pass the native buffer brand check.
    receive({
      source: page,
      data: {...data, blobData: {[Symbol.toStringTag]: 'ArrayBuffer', byteLength: 16}},
    })
    expect(onCandidate).toHaveBeenCalledOnce()
    source.stop()
    await expect(fetch(url)).rejects.toThrow()
  })
})
