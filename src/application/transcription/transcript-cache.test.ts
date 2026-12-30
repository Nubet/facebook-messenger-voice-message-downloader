import {describe, expect, it} from 'vitest'
import {TranscriptCache} from './transcript-cache'

describe('tab transcript cache', () => {
  it('only reuses the exact source and evicts the least recently used result', () => {
    const cache = new TranscriptCache(2)
    const result = {text: 'Example', language: 'en'}
    cache.set('blob:first', result)
    cache.set('blob:second', result)
    expect(cache.get('blob:first')).toEqual(result)
    expect(cache.get('blob:unknown')).toBeUndefined()
    cache.set('blob:third', result)
    expect(cache.get('blob:second')).toBeUndefined()
    expect(cache.get('blob:first')).toEqual(result)
    cache.clear()
    expect(cache.get('blob:first')).toBeUndefined()
  })
})
