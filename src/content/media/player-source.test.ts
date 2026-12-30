import {afterEach, describe, expect, it, vi} from 'vitest'
import {readPlayerSource} from './player-source'

class Media {src = 'https://cdn.fbsbx.com/voice.ogg'; currentSrc = ''}
class Node {
  __reactFiber$test: unknown
  querySelector() {return this}
  querySelectorAll() {return []}
}
afterEach(() => vi.unstubAllGlobals())
describe('page player source reader', () => {
  it('reads the audio ref for the controls rather than another message', () => {
    vi.stubGlobal('HTMLMediaElement', Media)
    vi.stubGlobal('Element', Node)
    const root = new Node()
    root.__reactFiber$test = {return: {memoizedProps: {audioEl: {current: new Media()}}}}
    expect(readPlayerSource(root as unknown as Element)).toBe('https://cdn.fbsbx.com/voice.ogg')
  })
  it('refuses to cross a shared list containing multiple players', () => {
    vi.stubGlobal('HTMLMediaElement', Media)
    vi.stubGlobal('Element', Node)
    const root = new Node()
    const list = new Node()
    list.querySelectorAll = () => [new Node(), new Node()] as never[]
    root.__reactFiber$test = {stateNode: list, memoizedProps: {audioEl: {current: new Media()}}}
    expect(readPlayerSource(root as unknown as Element)).toBeUndefined()
  })
  it('returns no identity when page internals are unavailable', () => {
    expect(readPlayerSource({querySelector: () => ({})} as unknown as Element)).toBeUndefined()
  })
})
