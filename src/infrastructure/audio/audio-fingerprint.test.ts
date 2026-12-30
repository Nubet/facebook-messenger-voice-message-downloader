import {describe, expect, it} from 'vitest'
import {fingerprintAudio} from './audio-fingerprint'

describe('local audio identity', () => {
  it('identifies identical bytes across copies and distinguishes equally sized recordings', async () => {
    const bytes = new Uint8Array([1, 2, 3]).buffer
    const hash = await fingerprintAudio(bytes)
    expect(hash).toMatch(/^[a-f0-9]{64}$/)
    expect(await fingerprintAudio(bytes.slice(0))).toBe(hash)
    expect(await fingerprintAudio(new Uint8Array([1, 2, 4]).buffer)).not.toBe(hash)
  })
})
