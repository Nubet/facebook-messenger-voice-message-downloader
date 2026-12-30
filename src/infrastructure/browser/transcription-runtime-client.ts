import {
  INITIAL_RUNTIME,
  type RuntimeCommand,
  type RuntimeSnapshot,
} from '../../messaging/transcription-messages'

/** One extension-origin host per Messenger tab; popup lifetime never owns its work. */
export class TranscriptionRuntimeClient {
  private frame: HTMLIFrameElement | null = null
  private port: MessagePort | null = null
  private connecting: Promise<void> | null = null
  private listeners = new Set<(snapshot: RuntimeSnapshot) => void>()
  private snapshot = INITIAL_RUNTIME
  private generation = 0
  private pending = new Map<
    string,
    {resolve: () => void; reject: (error: Error) => void; timer: ReturnType<typeof setTimeout>}
  >()

  getSnapshot = () => this.snapshot
  get started() {
    return this.connecting !== null
  }
  subscribe = (listener: (snapshot: RuntimeSnapshot) => void) => {
    this.listeners.add(listener)
    listener(this.snapshot)
    return () => {
      this.listeners.delete(listener)
    }
  }
  private connect() {
    if (this.connecting) return this.connecting
    this.connecting = this.createHost().catch((error) => {
      this.dispose()
      throw error
    })
    return this.connecting
  }
  private async createHost() {
    const generation = this.generation
    const token = crypto.randomUUID()
    await new Promise<void>((resolve, reject) => {
      chrome.runtime.sendMessage(
        {type: 'transcription.host-register', token},
        (response?: {success?: boolean}) => {
          if (chrome.runtime.lastError || !response?.success)
            reject(
              new Error('Could not authorize local transcription. Reload this page and try again.')
            )
          else resolve()
        }
      )
    })
    if (generation !== this.generation) throw new Error('Transcription was closed.')
    return new Promise<void>((resolve, reject) => {
      const frame = document.createElement('iframe')
      frame.src = chrome.runtime.getURL('transcription-runtime/index.html')
      frame.hidden = true
      frame.setAttribute('aria-hidden', 'true')
      frame.title = 'Local transcription engine'
      this.frame = frame
      const timeout = setTimeout(() => {
        this.dispose()
        reject(new Error('Could not start local transcription. Reload this page and try again.'))
      }, 15000)
      frame.onload = () => {
        const channel = new MessageChannel()
        this.port = channel.port1
        this.port.onmessage = (event) => {
          const value = event.data
          if (value.kind === 'snapshot') {
            clearTimeout(timeout)
            resolve()
            this.snapshot = value.snapshot
            this.listeners.forEach((listener) => listener(this.snapshot))
          } else if (value.kind === 'response') {
            const request = this.pending.get(value.id)
            if (!request) return
            clearTimeout(request.timer)
            this.pending.delete(value.id)
            if (value.error) request.reject(new Error(value.error))
            else request.resolve()
          }
        }
        frame.contentWindow?.postMessage(token, chrome.runtime.getURL('').replace(/\/$/, ''), [
          channel.port2,
        ])
      }
      document.documentElement.append(frame)
    })
  }
  async command(command: RuntimeCommand) {
    await this.connect()
    return new Promise<void>((resolve, reject) => {
      const id = crypto.randomUUID()
      const timer = setTimeout(() => {
        this.pending.delete(id)
        reject(new Error('Local transcription did not respond. Please retry.'))
      }, 15000)
      this.pending.set(id, {resolve, reject, timer})
      this.port?.postMessage(
        {id, command},
        command.type === 'prepare' && command.audio instanceof ArrayBuffer ? [command.audio] : []
      )
    })
  }
  dispose() {
    this.generation++
    this.port?.close()
    this.frame?.remove()
    this.port = null
    this.frame = null
    this.connecting = null
    this.pending.forEach((request) => {
      clearTimeout(request.timer)
      request.reject(new Error('Transcription was closed.'))
    })
    this.pending.clear()
    this.snapshot = INITIAL_RUNTIME
  }
}
