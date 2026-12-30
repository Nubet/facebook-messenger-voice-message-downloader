import type {AudioCandidate} from '../../domain/audio/audio-candidate'
import {isAllowedDownloadUrl} from '../../domain/download/download-policy'

export async function resolvePlayerAudio(playerId: string, root: HTMLElement): Promise<string> {
  const element = root.querySelector('audio, video')
  if (element instanceof HTMLMediaElement && element.currentSrc && isAllowedDownloadUrl(element.currentSrc)) return element.currentSrc
  return new Promise((resolve, reject) => {
    chrome.runtime.sendMessage({type: 'audio.resolve', playerId}, (response?: {candidate?: AudioCandidate; error?: string}) => {
      if (chrome.runtime.lastError || !response?.candidate) {
        reject(new Error(response?.error ?? 'Audio is not ready yet. Play the voice message briefly, then try again.')); return
      }
      if (!isAllowedDownloadUrl(response.candidate.url)) {reject(new Error('Audio source is not allowed.')); return}
      resolve(response.candidate.url)
    })
  })
}
