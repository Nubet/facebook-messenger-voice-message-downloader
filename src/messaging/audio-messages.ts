import type {AudioCandidate} from '../domain/audio/audio-candidate'
import type {DiagnosticTrace} from '../shared/diagnostics'
import {isExecutionContext, type ExecutionContext} from '../domain/audio/execution-context'
import {isRecord} from '../shared/is-record'

export type AudioDetectedMessage = {
  type: 'audio.detected'
  candidate: AudioCandidate
}

export type PlayerRegisteredMessage = {
  trace?: DiagnosticTrace
  type: 'player.registered'
  playerId: string
  durationMs: number
  sourceUrl?: string
  context: ExecutionContext
}

export type PlayerUnregisteredMessage = {
  type: 'player.unregistered'
  playerId: string
  context: ExecutionContext
}

export function isPlayerUnregisteredMessage(value: unknown): value is PlayerUnregisteredMessage {
  return (
    isRecord(value) &&
    value.type === 'player.unregistered' &&
    typeof value.playerId === 'string' &&
    isExecutionContext(value.context)
  )
}

export function isAudioDetectedMessage(value: unknown): value is AudioDetectedMessage {
  if (!isRecord(value)) return false

  return value.type === 'audio.detected' && isAudioCandidate(value.candidate)
}

export function isPlayerRegisteredMessage(value: unknown): value is PlayerRegisteredMessage {
  if (!isRecord(value)) return false

  return (
    value.type === 'player.registered' &&
    typeof value.playerId === 'string' &&
    (value.sourceUrl === undefined || typeof value.sourceUrl === 'string') &&
    typeof value.durationMs === 'number' &&
    isExecutionContext(value.context)
  )
}

function isAudioCandidate(value: unknown): value is AudioCandidate {
  if (!isRecord(value)) return false

  return (
    typeof value.url === 'string' &&
    (value.originalUrl === undefined || typeof value.originalUrl === 'string') &&
    (value.contentHash === undefined ||
      (typeof value.contentHash === 'string' && /^[a-f0-9]{64}$/.test(value.contentHash))) &&
    typeof value.durationMs === 'number' &&
    (value.mimeType === null || typeof value.mimeType === 'string') &&
    (value.source === 'network' || value.source === 'blob') &&
    isExecutionContext(value.context)
  )
}
