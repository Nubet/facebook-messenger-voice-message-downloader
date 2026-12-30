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
  it('removes earlier duration discovery when an exact source becomes known', async () => {
    const store = new AudioCorrelationStore()
    await store.registerPlayer('voice', 4000, context)
    await store.registerPlayer('voice', 4000, context, 'https://cdn.fbsbx.com/exact.ogg')
    await store.registerAudio(createCandidate())
    expect(await store.getCandidate('voice', context, false)).toBeNull()
  })

  it.each(['audio-first', 'player-first'] as const)('consumes exact sources without duration reuse (%s)', async (order) => {
    const store = new AudioCorrelationStore()
    const candidate = createCandidate()
    if (order === 'audio-first') await store.registerAudio(candidate)
    await store.registerPlayer('exact', 4000, context, candidate.url)
    await store.registerPlayer('unrelated', 4000, context)
    if (order === 'player-first') await store.registerAudio(candidate)
    expect(await store.getCandidate('unrelated', context, false)).toBeNull()
    expect(await store.getCandidate('exact', context)).toEqual(candidate)
    await store.unregisterPlayer('exact', context)
    await store.registerPlayer('remount', 4000, context, candidate.url)
    expect(await store.getCandidate('remount', context)).toEqual(candidate)
  })

  it.each(['expiry', 'capacity'] as const)('retains ambiguity after evidence eviction by %s and restart', async (reason) => {
    let now = 0
    let snapshot: import('../../domain/audio/correlation-persistence').PersistedCorrelationState | null = null
    const options = {now: () => now, maxRecords: 2, persistence: {
      load: async () => snapshot,
      save: async (state: NonNullable<typeof snapshot>) => {snapshot = state},
    }}
    const store = new AudioCorrelationStore(options)
    await store.registerPlayer('voice', 4000, context)
    await store.registerAudio(createCandidate())
    await store.registerAudio(createCandidate({url: 'https://cdn.fbsbx.com/other.ogg'}))
    if (reason === 'expiry') now = 31_000
    await store.registerAudio(createCandidate({url: 'https://cdn.fbsbx.com/third.ogg', durationMs: 20000}))
    expect(snapshot!.alternatives!.length).toBeLessThanOrEqual(2)
    expect(await store.getCandidate('voice', context)).toBeNull()
    const restored = new AudioCorrelationStore(options)
    expect(await restored.getCandidate('voice', context)).toBeNull()
    await restored.registerPlayer('exact', 4000, context, createCandidate().url)
    expect(await restored.getCandidate('exact', context)).not.toBeNull()
    await restored.registerPlayer('future', 4000, context)
    expect(await restored.getCandidate('future', context)).toBeNull()
  })

  it('rebinds repeated history remounts only to the exact player source', async () => {
    const store = new AudioCorrelationStore()
    const first = createCandidate({url: 'https://cdn.fbsbx.com/first.ogg'})
    const second = createCandidate({url: 'https://cdn.fbsbx.com/second.ogg'})
    await store.registerPlayer('original', 4000, context)
    await store.registerAudio(first)
    await store.registerAudio(second)
    await store.unregisterPlayer('original', context)
    for (let index = 0; index < 20; index++) {
      const id = `remount-${index}`
      await store.registerPlayer(id, 4000, context, first.url)
      await store.registerPlayer(id, 4000, context)
      expect(await store.getCandidate(id, context)).toEqual(first)
      await store.unregisterPlayer(id, context)
    }
    await store.registerPlayer('other-message', 4000, context, second.url)
    expect(await store.getCandidate('other-message', context)).toEqual(second)
    await store.registerPlayer('unknown-source', 4000, context, 'https://cdn.fbsbx.com/missing.ogg')
    expect(await store.getCandidate('unknown-source', context)).toBeNull()
    await store.registerPlayer('other-document', 4000, {...context, documentId: 'other'}, first.url)
    expect(await store.getCandidate('other-document', {...context, documentId: 'other'})).toBeNull()
  })

  it('recognizes the original page Blob URL while downloading its owned copy', async () => {
    const store = new AudioCorrelationStore()
    const candidate = createCandidate({source: 'blob', url: 'blob:owned', originalUrl: 'blob:page'})
    await store.registerAudio(candidate)
    await store.registerPlayer('remount', 4000, context, 'blob:page')
    expect(await store.getCandidate('remount', context)).toEqual(candidate)
  })

  it('waits for the exact source when metadata arrives after a remount', async () => {
    const store = new AudioCorrelationStore()
    const candidate = createCandidate()
    await store.registerPlayer('remount', 4000, context, candidate.url)
    await store.registerAudio(createCandidate({url: 'https://cdn.fbsbx.com/wrong.ogg'}))
    expect(await store.getCandidate('remount', context)).toBeNull()
    await store.registerAudio(candidate)
    expect(await store.getCandidate('remount', context)).toEqual(candidate)
    await store.revokeAudio(candidate.url, context)
    expect(await store.getCandidate('remount', context)).toBeNull()
  })

  it.each(['blob', 'network'] as const)(
    'allows transcription when identical Blob and CDN bytes are captured with %s first',
    async (firstSource) => {
      const store = new AudioCorrelationStore()
      const contentHash = 'a'.repeat(64)
      const blob = createCandidate({source: 'blob', url: 'blob:voice', durationMs: 5187, contentHash})
      const network = createCandidate({durationMs: 5187})
      await store.registerPlayer('voice', 5187, context)
      for (const source of firstSource === 'blob' ? [blob, network] : [network, blob])
        await store.registerAudio(source)
      expect(await store.getCandidate('voice', context)).toBeNull()
      expect(await store.getCandidate('voice', context, true)).toBeNull()
      expect(await store.getIdentityCandidates('voice', context)).toHaveLength(2)
      await store.updateContentHash(network, contentHash)
      expect(await store.getIdentityCandidates('voice', context)).toHaveLength(1)
      expect(await store.getCandidate('voice', context, true)).not.toBeNull()
    }
  )

  it('keeps different recordings with the same duration ambiguous', async () => {
    const store = new AudioCorrelationStore()
    await store.registerPlayer('voice', 5187, context)
    await store.registerAudio(createCandidate({durationMs: 5187, contentHash: 'a'.repeat(64)}))
    await store.registerAudio(createCandidate({
      source: 'blob', url: 'blob:different-voice', durationMs: 5187, contentHash: 'b'.repeat(64),
    }))
    expect(await store.getCandidate('voice', context, true)).toBeNull()
  })

  it('does not restore closed-tab sources when a fingerprint finishes later', async () => {
    const store = new AudioCorrelationStore()
    const candidate = createCandidate()
    await store.registerPlayer('voice', 4000, context)
    await store.registerAudio(candidate)
    await store.clearTab(context.tabId!)
    await store.updateContentHash(candidate, 'a'.repeat(64))
    await store.registerPlayer('replacement', 4000, context)
    expect(await store.getCandidate('replacement', context)).toBeNull()
  })

  it.each(['before', 'after'] as const)(
    'does not transfer audio by duration when another player registers %s removal',
    async (order) => {
      const store = new AudioCorrelationStore()
      const candidate = createCandidate({durationMs: 5187})
      await store.registerPlayer('old-player', 5187, context)
      await store.registerAudio(candidate)
      if (order === 'before') await store.registerPlayer('replacement', 5187, context)
      await store.unregisterPlayer('old-player', context)
      if (order === 'after') await store.registerPlayer('replacement', 5187, context)
      expect(await store.getCandidate('replacement', context)).toBeNull()
      expect(await store.getCandidate('replacement', context, true)).toBeNull()
      expect(await store.getCandidate('old-player', context, false)).toEqual(candidate)
    }
  )

  it('does not release sources across documents or steal from a connected player', async () => {
    const store = new AudioCorrelationStore()
    await store.registerPlayer('old-player', 5187, context)
    await store.registerAudio(createCandidate({durationMs: 5187}))
    await store.registerPlayer('different-player', 5187, context)
    await store.unregisterPlayer('old-player', {...context, documentId: 'other'})
    expect(await store.getCandidate('different-player', context)).toBeNull()
    expect(await store.getCandidate('old-player', context, false)).not.toBeNull()
  })

  it('retains all matched messages while models download and another message transcribes', async () => {
    let now = 1000
    const store = new AudioCorrelationStore({now: () => now})
    const short = createCandidate({durationMs: 5187, source: 'blob'})
    const long = createCandidate({durationMs: 88647, source: 'blob', url: 'blob:long'})
    await store.registerPlayer('short', 5000, context)
    await store.registerPlayer('long', 89000, context)
    await store.registerAudio(long)
    await store.registerAudio(short)
    now += 90_000
    await store.registerPlayer('long', 89000, context)
    expect(await store.getCandidate('long', context, true)).toEqual(long)
    expect(await store.getCandidate('long', context)).toEqual(long)
    expect(await store.getCandidate('short', context, true)).toEqual(short)
    expect(await store.getCandidate('long', {...context, documentId: 'other'})).toBeNull()
    await store.clearTab(context.tabId!)
    expect(await store.getCandidate('long', context)).toBeNull()
  })

  it('restores matched blob URLs after a background worker restart', async () => {
    let state: import('../../domain/audio/correlation-persistence').PersistedCorrelationState | null = null
    const persistence = {
      load: async () => state,
      save: async (value: NonNullable<typeof state>) => {
        state = value
      },
    }
    const first = new AudioCorrelationStore({persistence, now: () => 1000})
    const candidate = createCandidate({source: 'blob', url: 'blob:owned-by-content'})
    await first.registerPlayer('voice', 4000, context)
    await first.registerAudio(candidate)
    const restarted = new AudioCorrelationStore({persistence, now: () => 100_000})
    await restarted.registerPlayer('voice', 4000, context)
    expect(await restarted.getCandidate('voice', context, true)).toEqual(candidate)
  })

  it('bounds matched sources and keeps other tabs when a tab closes', async () => {
    let now = 0
    const store = new AudioCorrelationStore({maxRecords: 2, now: () => now})
    for (let index = 0; index < 3; index++) {
      now += 1
      const tabContext = {...context, tabId: index}
      await store.registerPlayer(`voice-${index}`, 4000, tabContext)
      await store.registerAudio(createCandidate({context: tabContext}))
    }
    expect(await store.getCandidate('voice-0', {...context, tabId: 0})).toBeNull()
    await store.clearTab(1)
    expect(await store.getCandidate('voice-1', {...context, tabId: 1})).toBeNull()
    expect(await store.getCandidate('voice-2', {...context, tabId: 2})).not.toBeNull()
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
    expect(await store.getCandidate('first', context)).toBeNull()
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

  it('retains ambiguity evidence beyond discovery expiry', async () => {
    let now = 1000
    const store = new AudioCorrelationStore({now: () => now, ttlMs: 100})
    await store.registerPlayer('first', 4000, context)
    await store.registerAudio(createCandidate())
    await store.registerPlayer('second', 4200, context)
    now += 101
    expect(await store.getCandidate('first', context, true)).toBeNull()
    await store.unregisterPlayer('second', context)
    expect(await store.getCandidate('first', context, true)).not.toBeNull()
  })

  it('removes ready and waiting sources after revocation', async () => {
    const store = new AudioCorrelationStore()
    const candidate = createCandidate({source: 'blob', url: 'blob:revoked'})
    await store.registerPlayer('voice', 4000, context)
    await store.registerAudio(candidate)
    await store.revokeAudio(candidate.url, {...context, documentId: 'other'})
    expect(await store.getCandidate('voice', context)).toEqual(candidate)
    await store.revokeAudio(candidate.url, context)
    expect(await store.getCandidate('voice', context)).toBeNull()
    expect(await store.getIdentityCandidates('voice', context)).toEqual([])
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
