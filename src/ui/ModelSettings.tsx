import {useEffect, useState, useSyncExternalStore} from 'react'
import {
  AUDIO_LANGUAGES,
  LANGUAGE_MODEL,
  LANGUAGE_MODELS,
  MODELS,
  SPEECH_MODEL,
  formatBytes,
  modelForLanguage,
} from '../domain/models/catalog'
import type {ModelCommand, RuntimeSnapshot} from '../messaging/transcription-messages'
import {transcriptionSettings} from '../infrastructure/browser/transcription-settings'

export interface ModelControls {
  getSnapshot(): RuntimeSnapshot
  subscribe(listener: (snapshot: RuntimeSnapshot) => void): () => void
  command(command: ModelCommand): Promise<void>
}

export function TranscriptionSettings({
  controls,
  standalone = false,
}: {
  controls: ModelControls | null
  standalone?: boolean
}) {
  const [language, setLanguage] = useState('auto')
  const [error, setError] = useState('')
  useEffect(() => {
    let active = true
    void transcriptionSettings
      .getLanguage()
      .then((value) => {
        if (active) setLanguage(value)
      })
      .catch(() => {
        if (active) setError('Could not load audio language.')
      })
    return () => {
      active = false
    }
  }, [])
  return (
    <section className="transcription_settings" aria-labelledby="transcription-title">
      <h2 id="transcription-title">Transcription</h2>
      <p>Runs on your device. Audio and transcripts are not uploaded.</p>
      <label className="language_setting">
        Default audio language
        <select
          value={language}
          onChange={(event) => {
            const next = event.target.value
            setLanguage(next)
            setError('')
            void transcriptionSettings
              .setLanguage(next)
              .catch(() => setError('Could not save audio language.'))
          }}
        >
          <option value="auto">Auto-detect</option>
          {AUDIO_LANGUAGES.map((item) => (
            <option key={item.code} value={item.code}>
              {item.name}
            </option>
          ))}
        </select>
      </label>
      {error && (
        <p className="error_message" role="alert">
          {error}
        </p>
      )}
      {controls ? (
        <ModelList controls={controls} language={language} standalone={standalone} />
      ) : (
        <p>Open Messenger to manage models here, or use the model manager.</p>
      )}
      {!standalone && (
        <button
          className="model_button"
          type="button"
          onClick={() => chrome.tabs.create({url: chrome.runtime.getURL('pages/models.html')})}
        >
          Open model manager
        </button>
      )}
      <small>
        Models are stored locally and can be removed anytime. Transcripts are kept only for the
        current session.
      </small>
    </section>
  )
}

function ModelList({
  controls,
  language,
  standalone,
}: {
  controls: ModelControls
  language: string
  standalone: boolean
}) {
  const snapshot = useSyncExternalStore(
    controls.subscribe,
    controls.getSnapshot,
    controls.getSnapshot
  )
  const [selected, setSelected] = useState(LANGUAGE_MODELS[0].id)
  const [error, setError] = useState('')
  const busy = !snapshot.modelsLoaded || snapshot.modelTask.status === 'downloading'
  const run = (command: ModelCommand) => {
    setError('')
    void controls
      .command(command)
      .catch((error) => setError(error instanceof Error ? error.message : 'Operation failed.'))
  }
  const needed =
    language === 'auto' ? [LANGUAGE_MODEL] : [modelForLanguage(language)!, SPEECH_MODEL]
  const missing = needed.filter((model) => !snapshot.installed.some((item) => item.id === model.id))
  const task = snapshot.modelTask
  return (
    <>
      {missing.length > 0 && (
        <button
          className="model_button primary"
          disabled={busy}
          onClick={() =>
            run({type: 'install', ids: missing.map((model) => model.id), resume: false})
          }
        >
          {language === 'auto' ? 'Download language detection' : 'Download selected language'} ·{' '}
          {formatBytes(missing.reduce((size, model) => size + model.bytes, 0))}
        </button>
      )}
      <p className="model_summary" role="status">
        {snapshot.modelsLoaded
          ? `${snapshot.installed.length} installed · ${formatBytes(snapshot.installed.reduce((size, item) => size + item.bytes, 0))}`
          : 'Loading models…'}
      </p>
      <ul className="model_list" aria-label="Installed models">
        {snapshot.installed.map((item) => (
          <li key={item.id}>
            <span>
              <strong>{MODELS.find((model) => model.id === item.id)?.name ?? item.id}</strong>
              <small>{formatBytes(item.bytes)}</small>
            </span>
            <button
              className="model_button"
              disabled={busy}
              aria-label={`Remove ${MODELS.find((model) => model.id === item.id)?.name ?? item.id}`}
              onClick={() => run({type: 'remove', id: item.id})}
            >
              Remove
            </button>
          </li>
        ))}
      </ul>
      {task.status === 'downloading' && (
        <div role="status" aria-live="polite">
          <p>
            Downloading {MODELS.find((model) => model.id === task.id)?.name}…{' '}
            {Math.floor((task.received / task.total) * 100)}%
          </p>
          <progress aria-label="Model download" max={task.total} value={task.received} />
          <button className="model_button" onClick={() => run({type: 'cancel-install'})}>
            Cancel download
          </button>
          <small>
            {standalone
              ? 'Keep this tab open until the download finishes.'
              : 'You can close this popup. Keep the Messenger tab open.'}
          </small>
        </div>
      )}
      {(error || task.status === 'error') && (
        <p className="error_message" role="alert">
          {error || (task.status === 'error' ? task.message : '')}
        </p>
      )}
      <details>
        <summary>Add another language</summary>
        <label className="language_setting">
          Language pack
          <select value={selected} onChange={(event) => setSelected(event.target.value)}>
            {LANGUAGE_MODELS.map((model) => (
              <option key={model.id} value={model.id}>
                {model.name} · {formatBytes(model.bytes)}
              </option>
            ))}
          </select>
        </label>
        <button
          className="model_button"
          disabled={busy || snapshot.installed.some((item) => item.id === selected)}
          onClick={() =>
            run({
              type: 'install',
              ids: [
                selected,
                ...(!snapshot.installed.some((item) => item.id === SPEECH_MODEL.id)
                  ? [SPEECH_MODEL.id]
                  : []),
              ],
              resume: false,
            })
          }
        >
          Download language pack
        </button>
      </details>
    </>
  )
}
