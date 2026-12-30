import {describe, expect, it} from 'vitest'
import {AudioCorrelationStore} from './audio-correlation-store'
import type {AudioCandidate} from '../../domain/audio/audio-candidate'
import type {ExecutionContext} from '../../domain/audio/execution-context'

const context: ExecutionContext = {tabId: 12, frameId: 0, documentId: 'doc-1'}

function createCandidate(overrides: Partial<AudioCandidate> = {}): AudioCandidate {
  return {
    url: 'https://video.fbcdn.net/audio.mp4',
    durationMs: 4_000,
    mimeType: 'audio/mp4',
    source: 'network',
    context,
    ...overrides,
  }
}

describe('audio correlation store', () => {
  it('explains expired matches instead of reporting only a generic missing source', async () => {
    let now = 1000
    const events: Array<{name: string; details: Record<string, unknown>}> = []
    const store = new AudioCorrelationStore({
      now: () => now,
      ttlMs: 100,
      onDiagnostic: (name, details) => events.push({name, details}),
    })
    await store.registerPlayer('voice', 4000, context)
    await store.registerAudio(createCandidate())
    now += 101
    expect(await store.getCandidate('voice', context)).toBeNull()
    expect(events).toContainEqual({
      name: 'correlation.expired',
      details: expect.objectContaining({kind: 'match'}),
    })
    expect(events).toContainEqual({
      name: 'correlation.resolve.rejected',
      details: expect.objectContaining({playerId: 'voice', reason: 'no-matched-candidate'}),
    })
  })
  it('records differing document contexts when duration alone cannot match audio', async () => {
    const events: Array<{name: string; details: Record<string, unknown>}> = []
    const store = new AudioCorrelationStore({
      onDiagnostic: (name, details) => events.push({name, details}),
    })
    await store.registerPlayer('voice', 4000, context)
    await store.registerAudio(
      createCandidate({context: {...context, documentId: 'another-document'}})
    )
    expect(await store.getCandidate('voice', context, true)).toBeNull()
    expect(events).toContainEqual({
      name: 'correlation.audio',
      details: expect.objectContaining({
        candidate: expect.objectContaining({
          context: expect.objectContaining({documentId: 'another-document'}),
        }),
        waitingPlayers: [expect.objectContaining({context})],
      }),
    })
  })
  it('rejects ambiguous duration matches for transcription', async () => {
    const store = new AudioCorrelationStore()
    await store.registerPlayer('first', 4000, context)
    await store.registerAudio(createCandidate())
    await store.registerPlayer('second', 4200, context)
    await store.registerAudio(
      createCandidate({url: 'https://video.fbcdn.net/second.mp4', durationMs: 4200})
    )
    expect(await store.getCandidate('first', context, true)).toBeNull()
    expect(await store.getCandidate('second', context, true)).toBeNull()
    expect(await store.getCandidate('first', context)).not.toBeNull()
  })
  it('matches an audio candidate to a registered player', async () => {
    const store = new AudioCorrelationStore()
    const candidate = createCandidate()

    await store.registerPlayer('player-1', 4_100, context)
    const match = await store.registerAudio(candidate)

    expect(match).toEqual({playerId: 'player-1', candidate})
    await expect(store.takeCandidate('player-1', context)).resolves.toEqual(candidate)
    await expect(store.takeCandidate('player-1', context)).resolves.toBeNull()
  })

  it('does not match candidates from another document', async () => {
    const store = new AudioCorrelationStore()
    const otherContext = {...context, documentId: 'doc-2'}

    await store.registerPlayer('player-1', 4_000, context)
    const match = await store.registerAudio(createCandidate({context: otherContext}))

    expect(match).toBeNull()
  })

  it('expires stale records', async () => {
    let now = 1_000
    const store = new AudioCorrelationStore({now: () => now, ttlMs: 100})

    await store.registerPlayer('player-1', 4_000, context)
    now += 101

    await store.registerAudio(createCandidate())

    await expect(store.takeCandidate('player-1', context)).resolves.toBeNull()
  })

  it('keeps a candidate available until a download succeeds', async () => {
    const store = new AudioCorrelationStore()
    const candidate = createCandidate()

    await store.registerPlayer('player-1', 4_000, context)
    await store.registerAudio(candidate)

    await expect(store.getCandidate('player-1', context)).resolves.toEqual(candidate)
    await expect(store.getCandidate('player-1', context)).resolves.toEqual(candidate)
    await expect(store.takeCandidate('player-1', context)).resolves.toEqual(candidate)
    await expect(store.getCandidate('player-1', context)).resolves.toBeNull()
  })
})
