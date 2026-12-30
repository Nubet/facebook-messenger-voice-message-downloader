import {RuntimeController} from './runtime-controller'
import {isRuntimeCommand} from '../messaging/transcription-messages'
import {initializeDiagnostics, diagnosticInfo} from '../shared/diagnostics'

initializeDiagnostics('transcription-runtime')

const allowedParents = ['https://www.facebook.com', 'https://www.messenger.com']
const authorization = new Promise<string>((resolve, reject) => {
  chrome.runtime.sendMessage({type: 'transcription.host-claim'}, (response?: {token?: string}) => {
    if (chrome.runtime.lastError || !response?.token)
      reject(new Error('Unauthorized transcription host.'))
    else resolve(response.token)
  })
})
// An externally embedded frame without a registered content script cannot accept commands.
void authorization.catch(() => {})
const controller = new RuntimeController()
async function connect(event: MessageEvent<unknown>) {
  if (event.source !== parent || !allowedParents.includes(event.origin) || event.ports.length !== 1)
    return
  const token = await authorization.catch(() => null)
  if (!token || event.data !== token) return
  diagnosticInfo('runtime.authorized')
  window.removeEventListener('message', connect)
  const port = event.ports[0]
  controller.subscribe((snapshot) => port.postMessage({kind: 'snapshot', snapshot}))
  port.onmessage = (message: MessageEvent<unknown>) => {
    const envelope = message.data
    if (
      !envelope ||
      typeof envelope !== 'object' ||
      !('id' in envelope) ||
      !('command' in envelope) ||
      !isRuntimeCommand(envelope.command)
    )
      return
    const id = envelope.id
    if (typeof id !== 'string') return
    void controller.command(envelope.command).then(
      () => port.postMessage({kind: 'response', id}),
      (error) =>
        port.postMessage({
          kind: 'response',
          id,
          error: error instanceof Error ? error.message : 'Operation failed.',
        })
    )
  }
  port.start()
}
window.addEventListener('message', connect)
window.addEventListener('pagehide', () => controller.dispose(), {once: true})
