import type {ModelCommand, RuntimeSnapshot} from '../messaging/transcription-messages'
import {LanguagePreference} from './LanguagePreference'

export interface ModelControls {
  getSnapshot(): RuntimeSnapshot
  subscribe(listener: (snapshot: RuntimeSnapshot) => void): () => void
  command(command: ModelCommand): Promise<void>
}

export function TranscriptionSettings() {
  return (
    <section className="transcription_settings" aria-labelledby="transcription-title">
      <h2 id="transcription-title">Transcription</h2>
      <LanguagePreference />
      <button className="model_button" type="button" onClick={() => {
        void chrome.tabs.create({url: chrome.runtime.getURL('pages/models.html')})
      }}>Manage languages</button>
    </section>
  )
}
