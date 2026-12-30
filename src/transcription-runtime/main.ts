import {RuntimeController} from './runtime-controller'
import {isRuntimeCommand} from '../messaging/transcription-messages'

const allowedParents = ['https://www.facebook.com', 'https://www.messenger.com']
const token = location.hash.slice(1)
const controller = new RuntimeController()
function connect(event: MessageEvent<unknown>) {
  if (event.source !== parent || !allowedParents.includes(event.origin) || event.data !== token || event.ports.length !== 1) return
  window.removeEventListener('message', connect)
  const port = event.ports[0]
  controller.subscribe(snapshot => port.postMessage({kind: 'snapshot', snapshot}))
  port.onmessage = (message: MessageEvent<unknown>) => {
    const envelope = message.data
    if (!envelope || typeof envelope !== 'object' || !('id' in envelope) || !('command' in envelope) || !isRuntimeCommand(envelope.command)) return
    const id = envelope.id
    if (typeof id !== 'string') return
    void controller.command(envelope.command).then(
      () => port.postMessage({kind: 'response', id}),
      error => port.postMessage({kind: 'response', id, error: error instanceof Error ? error.message : 'Operation failed.'})
    )
  }
  port.start()
}
window.addEventListener('message', connect)
window.addEventListener('pagehide', () => controller.dispose(), {once: true})
