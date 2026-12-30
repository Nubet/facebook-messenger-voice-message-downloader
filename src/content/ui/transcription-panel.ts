import {AUDIO_LANGUAGES, MODELS, formatBytes, languageName} from '../../domain/models/catalog'
import {INITIAL_RUNTIME, type RuntimeSnapshot} from '../../messaging/transcription-messages'
import {injectDownloadButton} from './download-button'

export type VoiceActions = {
  start(language: string): Promise<void>
  command(command: import('../../messaging/transcription-messages').RuntimeCommand): Promise<void>
  close(): void
}

export function injectVoiceActions(
  target: HTMLElement,
  onDownload: () => Promise<void>,
  actions: VoiceActions
) {
  const host = document.createElement('div')
  host.style.cssText = 'display:block;max-width:440px;min-width:0'
  const shadow = host.attachShadow({mode: 'closed'})
  const style = document.createElement('style')
  style.textContent = `
    :host{font:13px/1.5 system-ui,sans-serif;color:#172033}*{box-sizing:border-box}
    .actions{display:flex;align-items:center;gap:6px;flex-wrap:wrap}
    button,select{font:inherit;color:inherit}button{border:1px solid #cbd2df;border-radius:8px;background:#fff;padding:6px 10px;cursor:pointer}
    button:hover{background:#f1f5f9}button:disabled{opacity:.6;cursor:default}button:focus-visible,select:focus-visible{outline:2px solid #7257c7;outline-offset:2px}
    .transcribe{border-radius:999px;margin-top:6px;font-size:12px;font-weight:600;min-height:28px;padding:3px 10px}
    section{margin:8px 0;padding:12px;border:1px solid #e2e6ee;border-radius:10px;background:#fff;overflow-wrap:anywhere;box-shadow:0 2px 6px #0000000a}
    p{margin:8px 0;color:#5d687d}label{display:block;color:#5d687d;font-size:12px}select{display:block;width:100%;margin:4px 0 10px;border:1px solid #cbd2df;border-radius:6px;padding:6px;background:#fff}
    .text{white-space:pre-wrap;color:#172033;max-height:300px;overflow:auto;user-select:text}.error{color:#b42318}
    progress{width:100%;accent-color:#7257c7}small{display:block;color:#5d687d;margin:8px 0}
  `
  const row = document.createElement('div')
  row.className = 'actions'
  const downloadTarget = document.createElement('div')
  row.append(downloadTarget)
  const cleanDownload = injectDownloadButton(downloadTarget, onDownload)
  const transcribe = document.createElement('button')
  transcribe.className = 'transcribe'
  transcribe.type = 'button'
  transcribe.textContent = 'Transcribe'
  transcribe.setAttribute('aria-label', 'Transcribe voice message locally')
  row.append(transcribe)
  const panel = document.createElement('section')
  panel.hidden = true
  panel.setAttribute('aria-label', 'Voice message transcription')
  shadow.append(style, row, panel)
  target.append(host)
  let language = 'auto',
    state = INITIAL_RUNTIME,
    prepared = false,
    disposed = false
  let localError: string | null = null
  let starting = false
  let attempt = 0
  function button(label: string, handler: () => void | Promise<void>, disabled = false) {
    const element = document.createElement('button')
    element.type = 'button'
    element.textContent = label
    element.disabled = disabled
    element.onclick = () => {
      void Promise.resolve().then(handler).catch(fail)
    }
    return element
  }
  function text(value: string, className = '') {
    const p = document.createElement('p')
    p.textContent = value
    p.className = className
    return p
  }
  function fail(error: unknown) {
    if (disposed) return
    localError = error instanceof Error ? error.message : 'Transcription failed.'
    render()
  }
  async function start() {
    const currentAttempt = ++attempt
    localError = null
    panel.hidden = false
    starting = true
    state = {...state, transcription: {status: 'working', label: 'Preparing audio…'}}
    render()
    prepared = true
    try {
      await actions.start(language)
    } catch (error) {
      if (currentAttempt !== attempt) return
      prepared = false
      fail(error)
    } finally {
      if (currentAttempt === attempt) {
        starting = false
        render()
      }
    }
  }
  function close() {
    attempt++
    panel.hidden = true
    prepared = false
    starting = false
    localError = null
    actions.close()
    transcribe.focus()
  }
  function render() {
    if (disposed || panel.hidden) return
    const focus =
      shadow.activeElement instanceof HTMLElement
        ? shadow.activeElement.getAttribute('data-focus')
        : null
    panel.replaceChildren()
    const title = document.createElement('strong')
    title.textContent = 'Local transcription'
    panel.append(title)
    const status = document.createElement('div')
    status.setAttribute('role', 'status')
    status.setAttribute('aria-live', 'polite')
    panel.append(status)
    const current = starting
      ? {status: 'working' as const, label: 'Preparing audio…', progress: undefined}
      : state.transcription
    const busy = current.status === 'working'
    const label = document.createElement('label')
    label.textContent = 'Audio language'
    const select = document.createElement('select')
    select.setAttribute('data-focus', 'language')
    select.setAttribute('aria-label', 'Audio language')
    select.disabled = busy
    for (const option of [{code: 'auto', name: 'Auto-detect'}, ...AUDIO_LANGUAGES]) {
      const element = document.createElement('option')
      element.value = option.code
      element.textContent = option.name
      select.append(element)
    }
    select.value = language
    select.onchange = () => {
      language = select.value
      localError = null
      void (prepared ? actions.command({type: 'run', language}) : start()).catch(fail)
    }
    label.append(select)
    panel.append(label)
    const controls = document.createElement('div')
    controls.className = 'actions'
    if (localError) {
      const error = text(localError, 'error')
      error.setAttribute('role', 'alert')
      panel.append(error)
      controls.append(button('Retry', start))
    } else if (current.status === 'working') {
      status.textContent = current.label
      if (current.progress !== undefined) {
        const progress = document.createElement('progress')
        progress.max = 1
        progress.value = current.progress
        progress.setAttribute('aria-label', current.label)
        panel.append(progress)
      }
    } else if (current.status === 'model-required') {
      const missing = MODELS.filter((model) => current.modelIds.includes(model.id))
      status.textContent =
        current.language === 'auto'
          ? 'Set up local transcription'
          : `${languageName(current.language)} model required`
      panel.append(
        text(
          `Download ${missing.map((model) => model.name).join(' + ')} (${formatBytes(missing.reduce((size, model) => size + model.bytes, 0))}). Stored on this device for future use.`
        )
      )
      controls.append(
        button(
          'Download and continue',
          () => actions.command({type: 'install', ids: current.modelIds, resume: true}),
          state.modelTask.status === 'downloading'
        )
      )
    } else if (current.status === 'language-required') {
      status.textContent =
        'Could not confidently detect the language. Choose the audio language above.'
    } else if (current.status === 'done') {
      status.textContent = `Transcribed · ${languageName(current.result.language)}`
      panel.append(text(current.result.text || 'No speech detected.', 'text'))
      if (current.result.text)
        controls.append(
          button('Copy', async () => {
            try {
              await navigator.clipboard.writeText(current.result.text)
              status.textContent = 'Copied'
            } catch {
              throw new Error('Could not copy. Select the transcript text and copy it manually.')
            }
          })
        )
    } else if (current.status === 'error') {
      const error = text(current.message, 'error')
      error.setAttribute('role', 'alert')
      panel.append(error)
      controls.append(button('Retry', start))
    } else {
      status.textContent = 'Ready to transcribe.'
      controls.append(button('Transcribe', start))
    }
    const task = state.modelTask
    if (task.status === 'downloading') {
      panel.append(
        text(
          `Downloading ${MODELS.find((model) => model.id === task.id)?.name ?? 'model'}… ${Math.floor((task.received / task.total) * 100)}%`
        )
      )
      const progress = document.createElement('progress')
      progress.max = task.total
      progress.value = task.received
      progress.setAttribute('aria-label', 'Model download')
      panel.append(progress)
      controls.append(button('Cancel download', () => actions.command({type: 'cancel-install'})))
    } else if (task.status === 'error') {
      panel.append(text(task.message, 'error'))
    }
    controls.append(button(busy ? 'Cancel' : 'Hide', close))
    panel.append(controls)
    const privacy = document.createElement('small')
    privacy.textContent =
      'Runs on your device. Audio and transcripts are not uploaded. Kept only for this session.'
    panel.append(privacy)
    panel
      .querySelectorAll('button')
      .forEach((element) => element.setAttribute('data-focus', element.textContent ?? ''))
    if (focus)
      Array.from(panel.querySelectorAll<HTMLElement>('[data-focus]'))
        .find((element) => element.getAttribute('data-focus') === focus)
        ?.focus()
  }
  transcribe.onclick = () => {
    if (!panel.hidden) {
      panel.querySelector('select')?.focus()
      return
    }
    void start().then(() => panel.querySelector('select')?.focus())
  }
  return {
    update(snapshot: RuntimeSnapshot) {
      state = snapshot
      render()
    },
    setLanguage(value: string) {
      language = value
    },
    hide() {
      attempt++
      panel.hidden = true
      prepared = false
    },
    dispose() {
      attempt++
      disposed = true
      cleanDownload()
      host.remove()
    },
  }
}
