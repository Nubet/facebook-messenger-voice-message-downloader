import type {AudioCandidate} from './audio-candidate'
import type {ExecutionContext} from './execution-context'

export type PersistedPlayerRecord = {
  playerId: string
  durationMs: number
  sourceUrl?: string
  context: ExecutionContext
  createdAt: number
}

export type PersistedAudioRecord = {
  ambiguityUnknown?: boolean
  candidate: AudioCandidate
  createdAt: number
}

export type PersistedCorrelationState = {
  incompleteContexts?: ExecutionContext[]
  evidenceOverflow?: boolean
  connected?: PersistedPlayerRecord[]
  alternatives?: PersistedAudioRecord[]
  matches?: (PersistedPlayerRecord & PersistedAudioRecord)[]
  players: PersistedPlayerRecord[]
  audio: PersistedAudioRecord[]
}

export type StorePersistence = {
  load(): Promise<PersistedCorrelationState | null>
  save(state: PersistedCorrelationState): Promise<void>
}
