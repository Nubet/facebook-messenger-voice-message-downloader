import type {ExecutionContext} from './execution-context'

export type AudioSource = 'network' | 'blob'

export type AudioCandidate = {
  originalUrl?: string
  contentHash?: string
  url: string
  durationMs: number
  mimeType: string | null
  source: AudioSource
  context: ExecutionContext
}
