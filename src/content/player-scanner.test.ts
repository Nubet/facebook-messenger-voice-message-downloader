import {afterEach, describe, expect, it, vi} from 'vitest'
import {PlayerScanner} from './player-scanner'
import type {PlayerAdapter} from './dom/player-adapter'

class TestElement {
  isConnected = true
  children: TestElement[] = []
  contains(other: TestElement): boolean {
    return this === other || this.children.some((child) => child.contains(other))
  }
}

function setup() {
  let notify: (mutations: unknown[]) => void = () => {}
  let frame: (() => void) | null = null
  const body = new TestElement()
  const found = new Map<TestElement, TestElement[]>()
  vi.stubGlobal('Element', TestElement)
  vi.stubGlobal('document', {body})
  vi.stubGlobal('window', {
    requestAnimationFrame: (callback: () => void) => {frame = callback; return 1},
    cancelAnimationFrame: () => {frame = null},
  })
  vi.stubGlobal('MutationObserver', class {
    constructor(callback: typeof notify) {notify = callback}
    observe() {}
    disconnect() {}
  })
  const adapter = {
    findPlayers: (root: TestElement) => found.get(root) ?? [],
    readDuration: () => 5187,
    toDetectedPlayer: (root: TestElement) => ({root, durationMs: 5187, injectionTarget: root}),
  } as unknown as PlayerAdapter
  const cleanup = vi.fn()
  const detected = vi.fn(() => cleanup)
  const scanner = new PlayerScanner(adapter, detected)
  return {
    body, found, detected, cleanup, scanner,
    mutate: (...addedNodes: TestElement[]) => notify([{addedNodes}]),
    flush: () => {const callback = frame; frame = null; callback?.()},
  }
}

afterEach(() => vi.unstubAllGlobals())

describe('player discovery in virtualized history', () => {
  it('cleans up a replaced player before registering its replacement', () => {
    const test = setup()
    const old = new TestElement()
    test.found.set(test.body, [old])
    test.scanner.start()
    const replacement = new TestElement()
    old.isConnected = false
    test.found.set(test.body, [replacement])
    test.found.set(replacement, [replacement])
    test.mutate(replacement)
    expect(test.cleanup).toHaveBeenCalledOnce()
    test.flush()
    expect(test.detected).toHaveBeenCalledTimes(2)
    expect(test.cleanup.mock.invocationCallOrder[0]).toBeLessThan(test.detected.mock.invocationCallOrder[1])
  })

  it('keeps one registration when the same player is detected through nested wrappers', () => {
    const test = setup()
    const outer = new TestElement()
    const inner = new TestElement()
    outer.children = [inner]
    test.found.set(test.body, [outer])
    test.scanner.start()
    test.found.set(inner, [inner])
    test.mutate(inner)
    test.flush()
    expect(test.detected).toHaveBeenCalledOnce()
  })

  it('does not drop later mutations while a scan frame is pending', () => {
    const test = setup()
    test.scanner.start()
    const first = new TestElement()
    const second = new TestElement()
    test.found.set(first, [first])
    test.found.set(second, [second])
    test.mutate(first)
    test.mutate(second)
    test.flush()
    expect(test.detected).toHaveBeenCalledTimes(2)
  })
})
