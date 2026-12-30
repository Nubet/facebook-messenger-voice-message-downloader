import {useState, useSyncExternalStore} from 'react'
import {
  AUDIO_LANGUAGES, LANGUAGE_MODEL, LANGUAGE_MODELS, SPEECH_MODEL,
  formatBytes, modelForLanguage, modelsForLanguage, type ModelDescriptor,
} from '../domain/models/catalog'
import type {ModelCommand} from '../messaging/transcription-messages'
import type {ModelControls} from './ModelSettings'

export function LanguageManager({controls}: {controls: ModelControls}) {
  const snapshot = useSyncExternalStore(controls.subscribe, controls.getSnapshot, controls.getSnapshot)
  const [query, setQuery] = useState('')
  const [showAll, setShowAll] = useState(false)
  const [confirmRemoval, setConfirmRemoval] = useState<string | null>(null)
  const [error, setError] = useState('')
  const [pending, setPending] = useState(false)
  const [lastInstall, setLastInstall] = useState<string[]>([])
  const task = snapshot.modelTask
  const busy = !snapshot.modelsLoaded || task.status === 'downloading' || pending
  const installed = (id: string) => snapshot.installed.some((item) => item.id === id)
  const packs = LANGUAGE_MODELS.filter((model) => installed(model.id))
  const missingFor = (language: string) => modelsForLanguage(language).filter((model) => !installed(model.id))
  const run = async (command: ModelCommand) => {
    setError('')
    setPending(true)
    if (command.type === 'install') setLastInstall(command.ids)
    try { await controls.command(command) }
    catch (error) { setError(error instanceof Error ? error.message : 'Operation failed. Try again.') }
    finally { setPending(false) }
  }
  const download = (models: readonly ModelDescriptor[]) => {
    void run({type: 'install', ids: models.map((model) => model.id), resume: false})
  }
  const removal = (model: ModelDescriptor) => confirmRemoval === model.id ? (
    <div className="remove_confirmation">
      <p>Remove {model.name}? You will need to download these files to use them again.</p>
      <div className="button_group">
        <button className="model_button danger" disabled={busy} onClick={() => {
          void run({type: 'remove', id: model.id}).then(() => setConfirmRemoval(null))
        }}>Remove</button>
        <button className="model_button" onClick={() => setConfirmRemoval(null)}>Keep</button>
      </div>
    </div>
  ) : <button className="model_button" disabled={busy} onClick={() => setConfirmRemoval(model.id)}
    aria-label={`Remove ${model.name}`}>Remove</button>
  const matching = AUDIO_LANGUAGES.filter((item) =>
    `${item.name} ${item.code}`.toLocaleLowerCase('en').includes(query.trim().toLocaleLowerCase('en'))
  )
  const visible = query.trim() || showAll ? matching : matching.slice(0, 12)
  return (
    <>
      <section className="language_section" aria-labelledby="downloaded-title">
        <div className="section_heading">
          <h2 id="downloaded-title">Downloaded</h2>
          <span>{formatBytes(snapshot.installed.reduce((size, item) => size + item.bytes, 0))}</span>
        </div>
        {!snapshot.modelsLoaded ? <p role="status">Loading languages…</p> : (
          <>
            {packs.length === 0 && <p>No languages downloaded.</p>}
            <ul className="language_list">
              {packs.map((model) => <li key={model.id}>
                <div><strong>{model.name}</strong><small>{formatBytes(model.bytes)}</small></div>
                {removal(model)}
              </li>)}
            </ul>
          </>
        )}
      </section>
      {task.status === 'downloading' && <section className="download_status" aria-label="Download progress">
        <h2 role="status">Downloading required files</h2>
        <p>File {task.fileIndex} of {task.fileCount} · {Math.floor(task.received / task.total * 100)}%</p>
        <progress aria-label="Required files download" max={task.total} value={task.received} />
        <p>{formatBytes(task.received)} of {formatBytes(task.total)}. Keep this tab open until the download finishes.</p>
        <button className="model_button" onClick={() => void run({type: 'cancel-install'})}>Cancel download</button>
      </section>}
      {(error || task.status === 'error') && <div className="error_message" role="alert">
        <p>{error || (task.status === 'error' ? task.message : '')}</p>
        {!snapshot.modelsLoaded && <button className="model_button" disabled={pending}
          onClick={() => void run({type: 'snapshot'})}>Retry loading languages</button>}
        {task.status === 'error' && lastInstall.length > 0 && <button className="model_button" disabled={busy}
          onClick={() => void run({type: 'install', ids: lastInstall, resume: false})}>Retry download</button>}
      </div>}
      <section className="language_section" aria-labelledby="available-title">
        <h2 id="available-title">Add a language</h2>
        <label className="language_setting">Search languages
          <input type="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search by name" />
        </label>
        <ul className="language_list">
          {visible.map((item) => {
            const missing = missingFor(item.code)
            const pack = modelForLanguage(item.code)!
            return <li key={item.code}>
              <div><strong>{item.name}</strong>
                {pack.languages.length > 1 && <small>Shared files: {pack.name}</small>}
              </div>
              {missing.length === 0 ? <span className="installed_label">Installed</span>
                : <button className="model_button" disabled={busy} onClick={() => download(missing)}
                  aria-label={`Download ${item.name}, ${formatBytes(missing.reduce((sum, model) => sum + model.bytes, 0))}`}>
                  Download · {formatBytes(missing.reduce((sum, model) => sum + model.bytes, 0))}
                </button>}
            </li>
          })}
        </ul>
        {matching.length === 0 && <p role="status">No matching languages.</p>}
        {!query.trim() && !showAll && matching.length > visible.length && <button className="model_button"
          onClick={() => setShowAll(true)}>Show all languages</button>}
      </section>
      <section className="language_section" aria-labelledby="automatic-title">
        <h2 id="automatic-title">Automatic language detection</h2>
        <p>Identifies the spoken language. Its transcription files are downloaded separately when needed.</p>
        {installed(LANGUAGE_MODEL.id) ? removal(LANGUAGE_MODEL)
          : <button className="model_button" disabled={busy} onClick={() => download([LANGUAGE_MODEL])}>
            Download · {formatBytes(LANGUAGE_MODEL.bytes)}
          </button>}
      </section>
      {installed(SPEECH_MODEL.id) && <details className="language_section">
        <summary>Shared files · {formatBytes(SPEECH_MODEL.bytes)}</summary>
        <p>Speech detection is used by all downloaded languages.</p>
        {packs.length === 0 && removal(SPEECH_MODEL)}
      </details>}
    </>
  )
}
