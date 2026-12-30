import {userErrorMessage} from '../../ui/user-error-message'

export type DownloadButtonCleanup = () => void

export function injectDownloadButton(
  target: HTMLElement,
  onDownload: () => Promise<void>
): DownloadButtonCleanup {
  const button = document.createElement('button')
  const errorMessage = document.createElement('p')
  errorMessage.className = 'error download_error'
  errorMessage.setAttribute('role', 'alert')
  errorMessage.hidden = true
  let resetTimer: number | null = null
  let disposed = false
  button.type = 'button'
  button.className = 'download'
  button.textContent = 'Download'
  button.setAttribute('aria-label', 'Download voice message')
  button.setAttribute('aria-live', 'polite')

  const handleClick = async () => {
    if (button.disabled || disposed) return
    if (resetTimer !== null) window.clearTimeout(resetTimer)
    errorMessage.hidden = true
    button.disabled = true
    button.dataset.state = 'working'
    button.textContent = 'Downloading…'
    button.setAttribute('aria-label', 'Downloading voice message')
    try {
      await onDownload()
      if (disposed) return
      button.textContent = 'Download started'
        button.setAttribute('aria-label', 'Download started')
      resetTimer = window.setTimeout(() => {
        button.textContent = 'Download'
        button.setAttribute('aria-label', 'Download voice message')
        button.dataset.state = 'idle'
        button.disabled = false
        resetTimer = null
      }, 2500)
    } catch (error) {
      if (disposed) return
      button.textContent = 'Retry download'
      button.setAttribute('aria-label', 'Retry downloading voice message')
      button.dataset.state = 'error'
      button.disabled = false
      errorMessage.textContent = userErrorMessage(error, 'Could not download this voice message. Try again.')
      errorMessage.hidden = false
    }
  }

  button.addEventListener('click', handleClick)
  target.append(button, errorMessage)
  return () => {
    disposed = true
    button.removeEventListener('click', handleClick)
    if (resetTimer !== null) window.clearTimeout(resetTimer)
    button.remove()
    errorMessage.remove()
  }
}
