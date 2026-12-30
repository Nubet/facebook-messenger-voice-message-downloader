import type {AudioCandidate} from '../../domain/audio/audio-candidate'
import {isExecutionContext, type ExecutionContext} from '../../domain/audio/execution-context'
import type {
  PersistedAudioRecord,
  PersistedCorrelationState,
  PersistedPlayerRecord,
  StorePersistence,
} from '../../domain/audio/correlation-persistence'
import {isRecord} from '../../shared/is-record'

const DEFAULT_TTL_MS = 30_000
const DEFAULT_MAX_RECORDS = 200
const DEFAULT_DURATION_TOLERANCE_MS = 1_500

type PlayerRecord = PersistedPlayerRecord
type AudioRecord = PersistedAudioRecord

export type CorrelationMatch = {
  playerId: string
  candidate: AudioCandidate
}

export type AudioCorrelationStoreOptions = {
  onDiagnostic?: (event: string, details: Record<string, unknown>) => void
  now?: () => number
  persistence?: StorePersistence
  ttlMs?: number
  maxRecords?: number
  durationToleranceMs?: number
}

export class AudioCorrelationStore {
  private readonly log: NonNullable<AudioCorrelationStoreOptions['onDiagnostic']>
  private readonly players = new Map<string, PlayerRecord>()
  private readonly connected = new Map<string, PlayerRecord>()
  // Once discovery evidence is discarded, new duration-only associations are unsafe.
  private readonly incompleteContexts = new Map<string, ExecutionContext>()
  private evidenceOverflow = false
  private readonly alternatives = new Map<string, AudioRecord>()
  private readonly audio = new Map<string, AudioRecord>()
  private readonly readyCandidates = new Map<
    string,
    {playerId: string; candidate: AudioCandidate; createdAt: number; ambiguityUnknown?: boolean}
  >()
  private readonly now: () => number
  private readonly persistence: StorePersistence
  private readonly ttlMs: number
  private readonly maxRecords: number
  private readonly durationToleranceMs: number
  private readonly readyPromise: Promise<void>
  private saveQueue = Promise.resolve()

  constructor(options: AudioCorrelationStoreOptions = {}) {
    this.log = options.onDiagnostic ?? (() => {})
    this.now = options.now ?? Date.now
    this.persistence = options.persistence ?? emptyPersistence
    this.ttlMs = options.ttlMs ?? DEFAULT_TTL_MS
    this.maxRecords = options.maxRecords ?? DEFAULT_MAX_RECORDS
    this.durationToleranceMs = options.durationToleranceMs ?? DEFAULT_DURATION_TOLERANCE_MS
    this.readyPromise = this.restore()
  }

  async registerPlayer(
    playerId: string,
    durationMs: number,
    context: ExecutionContext,
    sourceUrl?: string
  ): Promise<CorrelationMatch | null> {
    await this.readyPromise
    this.cleanup()

    const playerKey = this.getPlayerKey(playerId, context)
    this.log('correlation.player', {
      playerId,
      durationMs,
      context,
      waitingAudio: [...this.audio.values()]
        .slice(0, 12)
        .map((record) => ({
          durationMs: record.candidate.durationMs,
          context: record.candidate.context,
        })),
    })
    sourceUrl ??= this.connected.get(playerKey)?.sourceUrl
    this.connected.set(playerKey, {playerId, durationMs, context, sourceUrl, createdAt: this.now()})
    if (sourceUrl) {
      this.players.delete(playerKey)
      const exact = [...this.alternatives.values(), ...this.readyCandidates.values()].find(({candidate}) =>
        hasSource(candidate, sourceUrl) && sameContext(candidate.context, context) &&
        Math.abs(candidate.durationMs - durationMs) <= this.durationToleranceMs)
      if (exact) {
        this.readyCandidates.set(playerKey, {playerId, candidate: exact.candidate, createdAt: this.now()})
        this.players.delete(playerKey)
        this.audio.delete(this.getAudioKey(exact.candidate))
        this.enforceLimit()
        await this.persist()
        this.log('correlation.match.source-confirmed', {playerId, url: sourceUrl})
        return {playerId, candidate: exact.candidate}
      }
      // Explicit source evidence must never fall back to another recording by duration.
      this.readyCandidates.delete(playerKey)
      await this.persist()
      this.log('correlation.source.pending', {playerId, url: sourceUrl})
      return null
    }
    const existing = this.readyCandidates.get(playerKey)
    if (
      existing &&
      Math.abs(existing.candidate.durationMs - durationMs) <= this.durationToleranceMs
    ) {
      this.players.delete(playerKey)
      this.log('correlation.match.reused', {playerId, ageMs: this.now() - existing.createdAt})
      return {playerId, candidate: existing.candidate}
    }
    this.readyCandidates.delete(playerKey)
    this.players.delete(playerKey)

    const match = this.findAudioMatch(durationMs, context)
    if (match) {
      this.audio.delete(match.key)
      this.readyCandidates.set(this.getPlayerKey(playerId, context), {
        playerId,
        candidate: match.record.candidate,
        createdAt: this.now(),
      })
      this.enforceLimit()
      await this.persist()
      this.log('correlation.matched', {
        playerId,
        direction: 'player-to-audio',
        candidate: match.record.candidate,
      })
      return {playerId, candidate: match.record.candidate}
    }

    this.players.set(playerKey, {
      playerId,
      durationMs,
      context,
      createdAt: this.now(),
    })
    this.enforceLimit()
    await this.persist()
    return null
  }

  async registerAudio(candidate: AudioCandidate): Promise<CorrelationMatch | null> {
    await this.readyPromise
    this.cleanup()

    if (candidate.durationMs <= 0) {
      this.log('correlation.audio.rejected', {reason: 'missing-duration', candidate})
      return null
    }
    this.log('correlation.audio', {
      candidate,
      waitingPlayers: [...this.players.values()].slice(0, 12),
    })

    this.alternatives.set(this.getAudioKey(candidate), {candidate, createdAt: this.now()})
    let exactMatch: CorrelationMatch | null = null
    for (const [key, player] of this.connected) {
      if (player.sourceUrl && hasSource(candidate, player.sourceUrl) && sameContext(player.context, candidate.context) &&
          Math.abs(player.durationMs - candidate.durationMs) <= this.durationToleranceMs) {
        this.readyCandidates.set(key, {playerId: player.playerId, candidate, createdAt: this.now()})
        this.players.delete(key)
        exactMatch = {playerId: player.playerId, candidate}
      }
    }
    if (exactMatch) {
      this.audio.delete(this.getAudioKey(candidate))
      this.enforceLimit()
      await this.persist()
      return exactMatch
    }
    const match = this.findPlayerMatch(candidate)
    if (match) {
      this.players.delete(match.key)
      this.readyCandidates.set(this.getPlayerKey(match.record.playerId, match.record.context), {
        playerId: match.record.playerId,
        candidate,
        createdAt: this.now(),
      })
      this.enforceLimit()
      await this.persist()
      this.log('correlation.matched', {
        playerId: match.record.playerId,
        direction: 'audio-to-player',
        candidate,
      })
      return {playerId: match.record.playerId, candidate}
    }

    const audioKey = this.getAudioKey(candidate)
    this.audio.set(audioKey, {candidate, createdAt: this.now()})
    this.enforceLimit()
    await this.persist()
    return null
  }

  async getIdentityCandidates(playerId: string, context: ExecutionContext): Promise<AudioCandidate[]> {
    await this.readyPromise
    this.cleanup()
    const matched = this.readyCandidates.get(this.getPlayerKey(playerId, context))
    if (!matched) return []
    const alternatives = [...this.alternatives.values()]
      .map((record) => record.candidate)
      .filter((candidate) =>
        sameContext(candidate.context, context) &&
        !sameAudio(candidate, matched.candidate) &&
        Math.abs(candidate.durationMs - matched.candidate.durationMs) <= this.durationToleranceMs
      )
    return [matched.candidate, ...alternatives]
  }

  async updateContentHash(candidate: AudioCandidate, contentHash: string): Promise<void> {
    await this.readyPromise
    // Enrich existing records only: an in-flight read must not resurrect a closed tab.
    for (const records of [this.audio, this.readyCandidates, this.alternatives]) {
      for (const record of records.values()) {
        if (
          record.candidate.url === candidate.url &&
          sameContext(record.candidate.context, candidate.context)
        )
          record.candidate = {...record.candidate, contentHash}
      }
    }
    await this.persist()
  }

  async unregisterPlayer(playerId: string, context: ExecutionContext): Promise<void> {
    await this.readyPromise
    const key = this.getPlayerKey(playerId, context)
    this.players.delete(key)
    this.connected.delete(key)
    // Removal alone does not prove which message replaced this DOM node.
    // Keep ownership rather than releasing audio into duration-based discovery.
    this.log('correlation.player.removed', {playerId, context})
    await this.persist()
  }

  async getCandidate(playerId: string, context: ExecutionContext, requireUnique = true) {
    await this.readyPromise
    this.cleanup()

    const key = this.getPlayerKey(playerId, context)
    const readyCandidate = this.readyCandidates.get(key)
    if (!readyCandidate) {
      this.log('correlation.resolve.rejected', {
        playerId,
        context,
        reason: 'no-matched-candidate',
        players: this.players.size,
        audio: this.audio.size,
        ready: this.readyCandidates.size,
      })
      return null
    }

    const confirmedSource = this.connected.get(key)?.sourceUrl
    if (confirmedSource && !hasSource(readyCandidate.candidate, confirmedSource)) return null
    if (requireUnique && !confirmedSource) {
      if (readyCandidate.ambiguityUnknown) {
        this.log('correlation.resolve.rejected', {playerId, reason: 'discarded-ambiguity-evidence'})
        return null
      }
      const duration = readyCandidate.candidate.durationMs
      const overlaps = (durationMs: number) =>
        Math.abs(durationMs - duration) <= this.durationToleranceMs
      for (const [otherKey, record] of this.connected) {
        if (
          otherKey !== key &&
          sameContext(record.context, context) &&
          overlaps(record.durationMs)
        ) {
          this.log('correlation.resolve.rejected', {playerId, reason: 'ambiguous-player', otherKey})
          return null
        }
      }
      for (const [otherKey, record] of this.readyCandidates) {
        if (
          otherKey !== key &&
          sameContext(record.candidate.context, context) &&
          overlaps(record.candidate.durationMs)
        ) {
          this.log('correlation.resolve.rejected', {playerId, reason: 'ambiguous-match', otherKey})
          return null
        }
      }
      for (const record of this.alternatives.values()) {
        if (
          sameContext(record.candidate.context, context) &&
          record.candidate.url !== readyCandidate.candidate.url &&
          sameAudio(record.candidate, readyCandidate.candidate)
        ) this.log('correlation.audio.alias', {
          playerId, source: record.candidate.source, url: record.candidate.url,
        })
        if (
          !sameAudio(record.candidate, readyCandidate.candidate) &&
          sameContext(record.candidate.context, context) &&
          overlaps(record.candidate.durationMs)
        ) {
          this.log('correlation.resolve.rejected', {
            playerId,
            reason: 'ambiguous-audio',
            candidate: record.candidate,
          })
          return null
        }
      }
    }

    this.log('correlation.resolve.ready', {
      playerId,
      context,
      ageMs: this.now() - readyCandidate.createdAt,
      candidate: readyCandidate.candidate,
    })
    return readyCandidate.candidate
  }

  async takeCandidate(playerId: string, context: ExecutionContext) {
    await this.readyPromise
    this.cleanup()

    const key = this.getPlayerKey(playerId, context)
    if (!this.readyCandidates.has(key)) return null

    const candidate = await this.getCandidate(playerId, context)
    if (!candidate) return null

    this.readyCandidates.delete(key)
    await this.persist()
    return candidate
  }

  async revokeAudio(url: string, context: ExecutionContext) {
    await this.readyPromise
    for (const records of [this.audio, this.readyCandidates, this.alternatives]) {
      for (const [key, record] of records) {
        if (record.candidate.url === url && sameContext(record.candidate.context, context)) records.delete(key)
      }
    }
    await this.persist()
  }

  async clearTab(tabId: number) {
    await this.readyPromise
    for (const [key, context] of this.incompleteContexts) {
      if (context.tabId === tabId) this.incompleteContexts.delete(key)
    }
    for (const [key, record] of this.connected) {
      if (record.context.tabId === tabId) this.connected.delete(key)
    }
    for (const [key, record] of this.players) {
      if (record.context.tabId === tabId) this.players.delete(key)
    }
    for (const records of [this.audio, this.readyCandidates, this.alternatives]) {
      for (const [key, record] of records) {
        if (record.candidate.context.tabId === tabId) records.delete(key)
      }
    }
    this.log('correlation.tab.cleared', {tabId})
    await this.persist()
  }

  private async restore() {
    const state = await this.persistence.load().catch(() => null)
    if (!state) return
    this.evidenceOverflow = state.evidenceOverflow === true
    for (const context of state.incompleteContexts ?? []) {
      if (isExecutionContext(context)) this.markIncomplete(context)
    }

    for (const record of state.connected ?? state.players) {
      if (isPlayerRecord(record)) this.connected.set(this.getPlayerKey(record.playerId, record.context), record)
    }
    for (const record of state.alternatives ?? state.audio) {
      if (isAudioRecord(record)) this.alternatives.set(this.getAudioKey(record.candidate), record)
    }
    state.players.forEach((record) => {
      if (isPlayerRecord(record)) {
        this.players.set(this.getPlayerKey(record.playerId, record.context), record)
      }
    })

    state.audio.forEach((record) => {
      if (isAudioRecord(record) && record.candidate.source !== 'blob') {
        this.audio.set(this.getAudioKey(record.candidate), record)
      }
    })

    for (const record of state.matches ?? []) {
      if (isPlayerRecord(record) && isAudioRecord(record)) {
        this.readyCandidates.set(this.getPlayerKey(record.playerId, record.context), {
          playerId: record.playerId,
          candidate: record.candidate,
          createdAt: record.createdAt,
          ambiguityUnknown: record.ambiguityUnknown === true,
        })
      }
    }
    this.cleanup()
  }

  private findAudioMatch(durationMs: number, context: ExecutionContext) {
    if (this.evidenceOverflow || this.incompleteContexts.has(getContextKey(context))) return null
    let best: {key: string; record: AudioRecord; score: number} | null = null

    for (const [key, record] of this.audio) {
      if (!sameContext(record.candidate.context, context)) continue

      const durationDiff = Math.abs(record.candidate.durationMs - durationMs)
      if (durationDiff > this.durationToleranceMs) continue

      const score = durationDiff * 1000 + Math.abs(record.createdAt - this.now())
      if (!best || score < best.score) best = {key, record, score}
    }

    return best
  }

  private findPlayerMatch(candidate: AudioCandidate) {
    if (this.evidenceOverflow || this.incompleteContexts.has(getContextKey(candidate.context))) return null
    let best: {key: string; record: PlayerRecord; score: number} | null = null

    for (const [key, record] of this.players) {
      if (!sameContext(record.context, candidate.context)) continue

      const durationDiff = Math.abs(record.durationMs - candidate.durationMs)
      if (durationDiff > this.durationToleranceMs) continue

      const score = durationDiff * 1000 + Math.abs(record.createdAt - this.now())
      if (!best || score < best.score) best = {key, record, score}
    }

    return best
  }

  private cleanup() {
    const expiresAt = this.now() - this.ttlMs

    for (const [key, record] of this.players) {
      if (record.createdAt < expiresAt) {
        this.log('correlation.expired', {kind: 'player', playerId: record.playerId})
        this.players.delete(key)
      }
    }

    for (const [key, record] of this.audio) {
      if (record.createdAt < expiresAt) {
        this.log('correlation.expired', {kind: 'audio', url: record.candidate.url})
        this.audio.delete(key)
      }
    }

    for (const [key, record] of this.alternatives) {
      if (record.createdAt < expiresAt) this.discardAlternative(key, record)
    }

    // A matched source belongs to its document, not to the short discovery window.
    // Blob URLs remain owned by the content script until it stops or evicts them.
    this.enforceLimit()
  }

  private markIncomplete(context: ExecutionContext) {
    const key = getContextKey(context)
    if (this.incompleteContexts.has(key)) return
    if (this.incompleteContexts.size >= this.maxRecords) this.evidenceOverflow = true
    else this.incompleteContexts.set(key, context)
  }

  private discardAlternative(key: string, record: AudioRecord) {
    this.markIncomplete(record.candidate.context)
    for (const match of this.readyCandidates.values()) {
      if (sameContext(match.candidate.context, record.candidate.context) &&
          !sameAudio(match.candidate, record.candidate) &&
          Math.abs(match.candidate.durationMs - record.candidate.durationMs) <= this.durationToleranceMs)
        match.ambiguityUnknown = true
    }
    this.alternatives.delete(key)
    this.audio.delete(key)
    this.log('correlation.evidence.discarded', {url: record.candidate.url})
  }

  private enforceLimit() {
    while (this.alternatives.size > this.maxRecords) {
      const oldest = this.getOldest(this.alternatives)
      if (!oldest) break
      this.discardAlternative(oldest.key, this.alternatives.get(oldest.key)!)
    }
    while (this.players.size + this.audio.size + this.readyCandidates.size > this.maxRecords) {
      const oldest = [this.players, this.audio, this.readyCandidates]
        .map((records) => ({records, oldest: this.getOldest<{createdAt: number}>(records)}))
        .filter((entry) => entry.oldest !== null)
        .sort((left, right) => left.oldest!.createdAt - right.oldest!.createdAt)[0]
      if (!oldest?.oldest) return
      oldest.records.delete(oldest.oldest.key)
      this.log('correlation.evicted', {reason: 'capacity', key: oldest.oldest.key})
    }
  }

  private getOldest<T extends {createdAt: number}>(records: Map<string, T>) {
    let oldest: {key: string; createdAt: number} | null = null

    for (const [key, record] of records) {
      if (!oldest || record.createdAt < oldest.createdAt) {
        oldest = {key, createdAt: record.createdAt}
      }
    }

    return oldest
  }

  private async persist() {
    const state = this.serialize()
    this.saveQueue = this.saveQueue.then(() => this.persistence.save(state)).catch(() => undefined)
    await this.saveQueue
  }

  private serialize(): PersistedCorrelationState {
    return {
      incompleteContexts: [...this.incompleteContexts.values()],
      evidenceOverflow: this.evidenceOverflow,
      connected: [...this.connected.values()],
      alternatives: [...this.alternatives.values()],
      matches: [...this.readyCandidates.values()].map((record) => ({
        ...record,
        durationMs: record.candidate.durationMs,
        context: record.candidate.context,
      })),
      players: [...this.players.values()],
      audio: [...this.audio.values()].filter((record) => record.candidate.source !== 'blob'),
    }
  }

  private getPlayerKey(playerId: string, context: ExecutionContext) {
    return `${getContextKey(context)}:player:${playerId}`
  }

  private getAudioKey(candidate: AudioCandidate) {
    return `${getContextKey(candidate.context)}:audio:${candidate.url}`
  }
}

function sameAudio(left: AudioCandidate, right: AudioCandidate) {
  return (
    left.url === right.url ||
    (left.contentHash !== undefined && left.contentHash === right.contentHash)
  )
}

function sameContext(left: ExecutionContext, right: ExecutionContext) {
  return (
    left.tabId === right.tabId &&
    left.frameId === right.frameId &&
    left.documentId === right.documentId
  )
}

function getContextKey(context: ExecutionContext) {
  return `${context.tabId ?? 'unknown'}:${context.frameId}:${context.documentId ?? 'unknown'}`
}

function isPlayerRecord(value: unknown): value is PlayerRecord {
  if (!isRecord(value)) return false

  return (
    typeof value.playerId === 'string' &&
    typeof value.durationMs === 'number' &&
    typeof value.createdAt === 'number' &&
    isExecutionContext(value.context)
  )
}

function isAudioRecord(value: unknown): value is AudioRecord {
  if (!isRecord(value)) return false

  const candidate = value.candidate
  if (!isRecord(candidate)) return false

  return (
    typeof value.createdAt === 'number' &&
    typeof candidate.url === 'string' &&
    typeof candidate.durationMs === 'number' &&
    (candidate.source === 'network' || candidate.source === 'blob') &&
    isExecutionContext(candidate.context)
  )
}

const emptyPersistence: StorePersistence = {
  async load() {
    return null
  },
  async save() {},
}

function hasSource(candidate: AudioCandidate, url: string) {
  return candidate.url === url || (candidate.source === 'blob' && candidate.originalUrl === url)
}
