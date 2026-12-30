import type {AudioCandidate} from '../../domain/audio/audio-candidate'
import {diagnosticInfo, diagnosticError} from '../../shared/diagnostics'

export async function resolveAudioDuration(candidate: AudioCandidate) {
  if (candidate.durationMs > 0) return candidate

  diagnosticInfo('audio.metadata.started', {url: candidate.url, context: candidate.context})
  try {
    const durationMs = await readAudioDuration(candidate.url)
    diagnosticInfo('audio.metadata.completed', {
      url: candidate.url,
      durationMs,
      context: candidate.context,
    })
    return {...candidate, durationMs}
  } catch (error) {
    diagnosticError('audio.metadata.failed', error, {
      url: candidate.url,
      context: candidate.context,
    })
    throw error
  }
}

function readAudioDuration(url: string) {
  return new Promise<number>((resolve, reject) => {
    const audio = new Audio()
    const timeout = window.setTimeout(() => {
      cleanup()
      reject(new Error('Audio metadata timeout'))
    }, 5000)

    const cleanup = () => {
      window.clearTimeout(timeout)
      audio.remove()
    }

    audio.preload = 'metadata'
    audio.addEventListener(
      'loadedmetadata',
      () => {
        const durationMs = Number.isFinite(audio.duration) ? Math.round(audio.duration * 1000) : 0
        cleanup()
        resolve(durationMs)
      },
      {once: true}
    )
    audio.addEventListener(
      'error',
      () => {
        cleanup()
        reject(new Error('Audio metadata unavailable'))
      },
      {once: true}
    )
    audio.src = url
  })
}
