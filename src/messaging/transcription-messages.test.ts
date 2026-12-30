import {describe, expect, it} from 'vitest'
import {isRuntimeCommand} from './transcription-messages'
import {LANGUAGE_MODEL} from '../domain/models/catalog'

describe('transcription message boundary', () => {
  it('accepts local audio and supported media hosts', () => {
    expect(isRuntimeCommand({type: 'prepare', audio: new ArrayBuffer(16), language: 'auto'})).toBe(
      true
    )
    expect(
      isRuntimeCommand({type: 'prepare', audio: 'https://video.xx.fbcdn.net/audio', language: 'en'})
    ).toBe(true)
  })
  it('rejects arbitrary URLs, oversized audio and unknown languages', () => {
    for (const audio of [
      'https://example.com/audio',
      'blob:https://www.messenger.com/example',
      new ArrayBuffer(64 * 1024 * 1024 + 1),
    ]) {
      expect(isRuntimeCommand({type: 'prepare', audio, language: 'auto'})).toBe(false)
    }
    expect(isRuntimeCommand({type: 'run', language: 'unsupported'})).toBe(false)
  })
  it('allows only catalog models and requires an explicit resume flag', () => {
    expect(isRuntimeCommand({type: 'install', ids: [LANGUAGE_MODEL.id], resume: false})).toBe(true)
    expect(isRuntimeCommand({type: 'install', ids: [LANGUAGE_MODEL.id], resume: true, language: 'pl'})).toBe(true)
    expect(isRuntimeCommand({type: 'install', ids: [LANGUAGE_MODEL.id], resume: true, language: 'unknown'})).toBe(false)
    expect(
      isRuntimeCommand({type: 'install', ids: ['https://example.com/model'], resume: true})
    ).toBe(false)
    expect(isRuntimeCommand({type: 'install', ids: [LANGUAGE_MODEL.id]})).toBe(false)
    expect(isRuntimeCommand({type: 'remove', id: 'unknown'})).toBe(false)
  })
})
