import {AUDIO_LANGUAGES, formatBytes, languageName, modelsForLanguage} from '../../domain/models/catalog'
import {INITIAL_RUNTIME, type RuntimeSnapshot} from '../../messaging/transcription-messages'
import {injectDownloadButton} from './download-button'
import type {Transcript} from '../../domain/transcription/transcription'
import {voiceActionContainer} from '../dom/voice-action-anchor'
import {VOICE_ACTION_STYLES} from './voice-action-styles'
import {userErrorMessage} from '../../ui/user-error-message'

export type VoiceActions = {
  start(language: string, reuse: boolean): Promise<Transcript | void>
  command(command: import('../../messaging/transcription-messages').RuntimeCommand): Promise<void>
  cancel(): void
}

export function injectVoiceActions(
  target: HTMLElement,
  onDownload: () => Promise<void>,
  actions: VoiceActions
) {
  const host = document.createElement('div')
  host.style.cssText = 'display:block;width:max-content;max-width:100%;min-width:0;flex:0 0 auto;align-self:flex-start;cursor:default'
  const shadow = host.attachShadow({mode: 'closed'})
  const style = document.createElement('style')
  style.textContent = VOICE_ACTION_STYLES
  const row = document.createElement('div')
  row.className = 'actions'
  const downloadTarget = document.createElement('div')
  downloadTarget.style.display = 'contents'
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
  // The top layer escapes Messenger's narrow flex items and overflow clipping.
  const dialog = document.createElement('dialog')
  dialog.setAttribute('aria-labelledby', 'transcription-title')
  dialog.append(panel)
  dialog.addEventListener('cancel', (event) => {
    event.preventDefault()
    close()
  })
  let pointerStartedOutside = false
  function isOutsideDialog(event: MouseEvent) {
    const bounds = dialog.getBoundingClientRect()
    return (
      event.target === dialog &&
      (event.clientX < bounds.left ||
        event.clientX > bounds.right ||
        event.clientY < bounds.top ||
        event.clientY > bounds.bottom)
    )
  }
  dialog.addEventListener('pointerdown', (event) => {
    pointerStartedOutside = event.button === 0 && isOutsideDialog(event)
  })
  dialog.addEventListener('pointercancel', () => {
    pointerStartedOutside = false
  })
  dialog.addEventListener('click', (event) => {
    const dismiss = pointerStartedOutside && isOutsideDialog(event)
    pointerStartedOutside = false
    if (dismiss) close()
  })
  shadow.append(style, row, dialog)
  const container = voiceActionContainer(target)
  if (container) container.append(host)
  else target.after(host)
  // Extension interactions must not bubble into Messenger's playback handlers.
  host.addEventListener('click', (event) => event.stopPropagation())
  host.addEventListener('pointerdown', (event) => event.stopPropagation())
  let language = 'auto',
    state = INITIAL_RUNTIME,
    prepared = false,
    disposed = false
  let localError: string | null = null
  let starting = false
  let attempt = 0
  let editingLanguage = false
  let previousResult: Transcript | null = null
  let renderKey = ''
  function updateActionLabel() {
    const label = state.transcription.status === 'done' ? 'View transcript'
      : state.modelTask.status === 'downloading' ? 'Downloading…'
      : starting || state.transcription.status === 'working' ? 'Transcribing…' : 'Transcribe'
    transcribe.textContent = label
    transcribe.setAttribute('aria-label', label === 'View transcript' ? 'View voice message transcript' : `${label} voice message`)
  }
  function button(label: string, handler: () => void | Promise<void>, disabled = false) {
    const element = document.createElement('button')
    element.type = 'button'
    element.textContent = label
    if (['Download and transcribe', 'Download and detect language', 'Transcribe again', 'Retry download', 'Retry', 'Copy', 'Transcribe'].includes(label))
      element.className = 'primary'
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
    localError = userErrorMessage(error, 'Transcription failed. Try again.')
    render()
  }
  async function start(reuse = false) {
    const currentAttempt = ++attempt
    localError = null
    if (state.transcription.status === 'done') previousResult = state.transcription.result
    editingLanguage = false
    panel.hidden = false
    starting = true
    state = {...state, transcription: {status: 'working', label: 'Preparing audio…'}}
    render()
    if (!dialog.open) {
      dialog.showModal()
      panel.querySelector<HTMLElement>('h2')?.focus()
    }
    prepared = true
    try {
      const cached = await actions.start(language, reuse)
      if (currentAttempt === attempt && cached) {
        state = {...state, transcription: {status: 'done', result: cached}}
        transcribe.textContent = 'View transcript'
      }
    } catch (error) {
      if (currentAttempt !== attempt) return
      prepared = false
      state = {...state, transcription: {status: 'idle'}}
      fail(error)
    } finally {
      if (currentAttempt === attempt) {
        starting = false
        render()
      }
    }
  }
  function close() {
    panel.hidden = true
    dialog.close()
    transcribe.focus()
  }
  function cancel() {
    attempt++
    starting = false
    prepared = false
    actions.cancel()
    state = {...state, transcription: {status: 'idle'}}
    transcribe.textContent = 'Transcribe'
    render()
  }
  function updateProgress() {
    const task = state.modelTask
    const current = state.transcription
    const progress = panel.querySelector<HTMLProgressElement>('progress')
    const description = panel.querySelector<HTMLElement>('[data-download]')
    if (task.status === 'downloading') {
      if (progress) {
        progress.max = task.total
        progress.value = task.received
      }
      if (description) description.textContent = `File ${task.fileIndex} of ${task.fileCount} · ${Math.floor(task.received / task.total * 100)}% · ${formatBytes(task.received)} of ${formatBytes(task.total)}`
    } else if (current.status === 'working' && progress) {
      if (current.progress === undefined) progress.removeAttribute('value')
      else {
        progress.max = 1
        progress.value = current.progress
      }
    }
  }
  function render() {
    updateActionLabel()
    if (disposed || panel.hidden) return
    const current = starting
      ? {status: 'working' as const, label: 'Preparing audio…', progress: undefined}
      : state.transcription
    const task = state.modelTask
    // Progress events update existing nodes, preserving focus, selection and scroll.
    const key = JSON.stringify({
      current: current.status === 'working' ? {...current, progress: undefined} : current,
      task: task.status === 'downloading' ? {status: task.status} : task,
      installed: state.installed.map((item) => item.id),
      language, editingLanguage, localError,
    })
    if (key === renderKey) {
      updateProgress()
      return
    }
    renderKey = key
    const focus = shadow.activeElement?.getAttribute('data-focus')
    panel.replaceChildren()
    const header = document.createElement('header')
    header.className = 'dialog_header'
    const body = document.createElement('div')
    body.className = 'dialog_body'
    const title = document.createElement('h2')
    title.id = 'transcription-title'
    title.tabIndex = -1
    title.className = 'title'
    title.textContent = 'Transcription'
    header.append(title)
    const status = document.createElement('div')
    status.className = 'status'
    status.setAttribute('role', 'status')
    status.setAttribute('aria-live', 'polite')
    body.append(status)
    const busy = current.status === 'working' || task.status === 'downloading'
    const controls = document.createElement('div')
    controls.className = 'dialog_actions'
    const showLanguage = !busy && (current.status !== 'done' || editingLanguage)
    if (showLanguage) {
      const label = document.createElement('label')
      label.textContent = 'Audio language'
      const select = document.createElement('select')
      select.setAttribute('data-focus', 'language')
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
        render()
      }
      label.append(select)
      body.append(label)
    }
    if (task.status === 'downloading') {
      status.textContent = 'Downloading required files…'
      const description = text('')
      description.dataset.download = ''
      body.append(description)
      const progress = document.createElement('progress')
      progress.setAttribute('aria-label', 'Required files download')
      body.append(progress)
      controls.append(button('Cancel download', () => actions.command({type: 'cancel-install'})))
    } else if (localError && current.status !== 'done') {
      const error = text(localError, 'error')
      error.setAttribute('role', 'alert')
      body.append(error)
      controls.append(button('Retry', start))
    } else if (current.status === 'working') {
      status.textContent = current.label
      const progress = document.createElement('progress')
      progress.setAttribute('aria-label', current.label)
      body.append(progress)
      controls.append(button('Cancel transcription', cancel))
    } else if (current.status === 'model-required') {
      const missing = modelsForLanguage(language).filter(
        (model) => !state.installed.some((item) => item.id === model.id)
      )
      status.textContent = 'Set up transcription'
      if (missing.length) {
        body.append(text(`Download ${formatBytes(missing.reduce((size, model) => size + model.bytes, 0))} once. The files stay on this device until you remove them.`))
        if (language === 'auto')
          body.append(text('This download identifies the language. You may then need its language files. Choose a language above to download its required files together.'))
      }
      controls.append(button(
        missing.length
          ? task.status === 'error' ? 'Retry download'
            : language === 'auto' ? 'Download and detect language' : 'Download and transcribe'
          : 'Transcribe',
        () => missing.length
          ? actions.command({type: 'install', ids: missing.map((model) => model.id), resume: true, language})
          : actions.command({type: 'run', language})
      ))
    } else if (current.status === 'language-required') {
      status.textContent = 'Choose the language spoken in this message.'
      controls.append(button('Transcribe', () => actions.command({type: 'run', language}), language === 'auto'))
    } else if (current.status === 'done') {
      status.textContent = languageName(current.result.language)
      body.append(text(current.result.text || 'No speech detected.', 'text'))
      if (current.result.text) {
        const copy = button('Copy', async () => {
          try {
            await navigator.clipboard.writeText(current.result.text)
            copy.textContent = 'Copied'
            copy.setAttribute('aria-label', 'Transcript copied')
          } catch {
            throw new Error('Could not copy. Select the transcript text and copy it manually.')
          }
        })
        controls.append(copy)
      }
      if (editingLanguage) {
        controls.append(button('Transcribe again', start))
        controls.append(button('Keep current transcript', () => { editingLanguage = false; render() }))
      } else controls.append(button('Change language', () => {
        language = current.result.language
        editingLanguage = true
        render()
        panel.querySelector('select')?.focus()
      }))
    } else if (current.status === 'error') {
      const error = text(current.message, 'error')
      error.setAttribute('role', 'alert')
      body.append(error)
      controls.append(button('Retry', start))
    } else {
      status.textContent = 'Ready to transcribe.'
      controls.append(button('Transcribe', start))
    }
    if (task.status === 'error') {
      const error = text(task.message, 'error')
      error.setAttribute('role', 'alert')
      body.append(error)
    }
    if (localError && current.status === 'done') {
      const error = text(localError, 'error')
      error.setAttribute('role', 'alert')
      body.append(error)
    }
    if (previousResult && current.status !== 'done') {
      const details = document.createElement('details')
      const summary = document.createElement('summary')
      summary.textContent = 'Previous transcript'
      details.append(summary, text(previousResult.text, 'text'))
      body.append(details)
    }
    const exit = button('Exit', close)
    exit.className = 'exit'
    controls.append(exit)
    panel.append(header, body, controls)
    updateProgress()
    panel.querySelectorAll('button').forEach((element) =>
      element.setAttribute('data-focus', element.textContent ?? '')
    )
    if (focus) {
      const next = Array.from(panel.querySelectorAll<HTMLElement>('[data-focus]'))
        .find((element) => element.getAttribute('data-focus') === focus)
      const target = next ?? title
      target.focus()
    }
  }
  transcribe.onclick = () => {
    if (!panel.hidden) {
      panel.querySelector('select')?.focus()
      return
    }
    if (prepared || state.transcription.status === 'done') {
      panel.hidden = false
      render()
      dialog.showModal()
      panel.querySelector<HTMLElement>('h2')?.focus()
    } else void start(true)
  }
  return {
    update(snapshot: RuntimeSnapshot) {
      const previous = state.transcription
      state = snapshot
      if (snapshot.transcription.status === 'model-required' && snapshot.transcription.language !== 'auto'
        && (previous.status !== 'model-required' || previous.language !== snapshot.transcription.language))
        language = snapshot.transcription.language
      render()
    },
    setLanguage(value: string) {
      if (!prepared && state.transcription.status === 'idle') language = value
    },
    hide() {
      attempt++
      panel.hidden = true
      dialog.close()
      prepared = false
      starting = false
      if (state.transcription.status !== 'done') {
        state = {...state, transcription: {status: 'idle'}}
      }
      updateActionLabel()
    },
    dispose() {
      attempt++
      disposed = true
      dialog.close()
      cleanDownload()
      host.remove()
    },
  }
}
