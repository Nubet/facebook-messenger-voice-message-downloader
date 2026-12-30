import {readPlayerSource} from './player-source'
const originalCreateObjectUrl = URL.createObjectURL.bind(URL)
let captureEnabled = false
let diagnosticCount = 0
let diagnosticsConnected = false
const pendingDiagnostics: unknown[] = []
function log(event: string, details: Record<string, unknown> = {}) {
  if (
    typeof __FVM_DIAGNOSTICS__ === 'undefined' ||
    !__FVM_DIAGNOSTICS__ ||
    diagnosticCount++ >= 300
  )
    return
  const record = {
    source: 'VOICE_MESSAGE_DOWNLOADER',
    type: 'audio.interceptor-diagnostic',
    event,
    details,
  }
  if (diagnosticsConnected) window.postMessage(record, '*')
  else if (pendingDiagnostics.length < 50) pendingDiagnostics.push(record)
}

export default function initial() {
  log('interceptor.started')
  const handleCommand = (event: MessageEvent<unknown>) => {
    if (event.source !== window) return
    const command = event.data as {type?: string; requestId?: string} | null
    if (captureEnabled && command?.type === 'fvm.player-source' &&
        typeof command.requestId === 'string' && /^[a-f0-9-]{36}$/.test(command.requestId)) {
      const root = document.querySelector(`[data-fvm-source-request="${command.requestId}"]`)
      window.postMessage({type: 'fvm.player-source-result', requestId: command.requestId,
        url: root ? readPlayerSource(root) : undefined}, '*')
      return
    }
    if (!isCaptureCommand(event.data)) return

    captureEnabled = event.data.enabled
    diagnosticsConnected = true
    for (const record of pendingDiagnostics.splice(0)) window.postMessage(record, '*')
    log('interceptor.capture-state', {enabled: captureEnabled})
  }

  window.addEventListener('message', handleCommand)

  URL.createObjectURL = (object: Blob | MediaSource) => {
    const blobUrl = originalCreateObjectUrl(object)
    log('interceptor.object-url', {
      mimeType: object instanceof Blob ? object.type : 'MediaSource',
      bytes: object instanceof Blob ? object.size : undefined,
      captureEnabled,
    })

    if (captureEnabled && object instanceof Blob && object.type.startsWith('audio/')) {
      const audio = new Audio(blobUrl)
      audio.addEventListener(
        'loadedmetadata',
        () => {
          log('interceptor.metadata', {
            durationMs: Math.round(audio.duration * 1000),
            mimeType: object.type,
            bytes: object.size,
          })
          void object
            .arrayBuffer()
            .then((blobData) => {
              window.postMessage(
                {
                  source: 'VOICE_MESSAGE_DOWNLOADER',
                  type: 'audio.blob-detected',
                  blobUrl,
                  blobType: object.type,
                  durationMs: Number.isFinite(audio.duration)
                    ? Math.round(audio.duration * 1000)
                    : 0,
                  blobData,
                },
                '*',
                [blobData]
              )
            })
            .catch((error: unknown) =>
              log('interceptor.read-failed', {
                message: error instanceof Error ? error.message : 'Blob read failed',
              })
            )
        },
        {once: true}
      )
      audio.addEventListener(
        'error',
        () => log('interceptor.metadata-failed', {code: audio.error?.code, mimeType: object.type}),
        {once: true}
      )
    }

    return blobUrl
  }

  return () => {
    window.removeEventListener('message', handleCommand)
    URL.createObjectURL = originalCreateObjectUrl
  }
}

function isCaptureCommand(value: unknown): value is {enabled: boolean} {
  if (typeof value !== 'object' || value === null) return false

  const command = value as {source?: unknown; type?: unknown; enabled?: unknown}
  return (
    command.source === 'VOICE_MESSAGE_DOWNLOADER' &&
    command.type === 'audio.capture-state' &&
    typeof command.enabled === 'boolean'
  )
}
