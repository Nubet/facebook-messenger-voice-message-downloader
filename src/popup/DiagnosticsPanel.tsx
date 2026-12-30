import {useState} from 'react'

export function DiagnosticsPanel() {
  const [status, setStatus] = useState('')
  const [busy, setBusy] = useState(false)
  async function run(type: 'diagnostics.export' | 'diagnostics.clear') {
    setBusy(true)
    try {
      const result = await new Promise<any>((resolve, reject) => {
        chrome.runtime.sendMessage({type}, (response) => {
          const error = chrome.runtime.lastError
          if (error) reject(new Error(error.message))
          else resolve(response)
        })
      })
      if (!result || result.error) throw new Error(result?.error ?? 'Diagnostics did not respond.')
      if (type === 'diagnostics.export') {
        const url = URL.createObjectURL(
          new Blob([JSON.stringify(result, null, 2)], {type: 'application/json'})
        )
        const anchor = document.createElement('a')
        anchor.href = url
        anchor.download = `voice-diagnostics-${Date.now()}.json`
        anchor.click()
        setTimeout(() => URL.revokeObjectURL(url), 30000)
        setStatus(`Exported ${result.records.length} events.`)
      } else setStatus('Diagnostic logs cleared.')
    } catch (error) {
      setStatus(error instanceof Error ? error.message : 'Operation failed.')
    } finally {
      setBusy(false)
    }
  }
  return (
    <section className="transcription_settings" aria-label="Development diagnostics">
      <h2>Development diagnostics</h2>
      <p>
        Recording locally in this development build. Reproduce the problem, then export the logs.
        Audio and transcripts are excluded.
      </p>
      <button
        className="model_button"
        disabled={busy}
        onClick={() => void run('diagnostics.export')}
      >
        Export diagnostic logs
      </button>{' '}
      <button
        className="model_button"
        disabled={busy}
        onClick={() => void run('diagnostics.clear')}
      >
        Clear logs
      </button>
      <p role="status">{status}</p>
    </section>
  )
}
