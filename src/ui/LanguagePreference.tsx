import {useEffect, useState} from 'react'
import {AUDIO_LANGUAGES} from '../domain/models/catalog'
import {transcriptionSettings} from '../infrastructure/browser/transcription-settings'

export function LanguagePreference() {
  const [language, setLanguage] = useState('auto')
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  useEffect(() => {
    let active = true
    const refresh = () => {
      void transcriptionSettings.getLanguage().then((value) => {
        if (active) { setLanguage(value); setError('') }
      }).catch(() => {
        if (active) setError('Could not load audio language. Reopen this page to retry.')
      }).finally(() => { if (active) setLoading(false) })
    }
    refresh()
    const unsubscribe = transcriptionSettings.subscribe(refresh)
    return () => { active = false; unsubscribe() }
  }, [])
  return (
    <>
      <label className="language_setting">
        Default audio language
        <select value={language} disabled={loading || saving} onChange={(event) => {
          const previous = language
          const next = event.target.value
          setLanguage(next)
          setError('')
          setSaving(true)
          void transcriptionSettings.setLanguage(next).catch(() => {
            setLanguage(previous)
            setError('Could not save audio language. Try again.')
          }).finally(() => setSaving(false))
        }}>
          <option value="auto">Auto-detect</option>
          {AUDIO_LANGUAGES.map((item) => <option key={item.code} value={item.code}>{item.name}</option>)}
        </select>
      </label>
      {error && <p className="error_message" role="alert">{error}</p>}
    </>
  )
}
