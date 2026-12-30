import {readAudio} from '../infrastructure/audio/audio-reader'
import {fingerprintAudio} from '../infrastructure/audio/audio-fingerprint'
import {NetworkAudioSource} from './media/network-audio-source'
import {registerTranscriptionHosts} from './transcription-hosts'
import {browserMessaging} from '../infrastructure/browser/browser-messaging'
import {browserStorage} from '../infrastructure/browser/browser-storage'
import {browserCorrelationStorage} from '../infrastructure/browser/browser-correlation-storage'
import {browserDownloads} from '../infrastructure/browser/browser-downloads'
import {isAllowedDownloadUrl, getDownloadFilename} from '../domain/download/download-policy'
import {AudioCorrelationStore} from './audio/audio-correlation-store'
import type {ExecutionContext} from '../domain/audio/execution-context'
import {diagnosticError, diagnosticInfo, adoptDiagnosticTrace} from '../shared/diagnostics'
import {registerDiagnosticRecorder} from './diagnostic-recorder'

registerDiagnosticRecorder()

const correlationStore = new AudioCorrelationStore({
  persistence: browserCorrelationStorage,
  onDiagnostic: diagnosticInfo,
})
registerTranscriptionHosts()
chrome.runtime.onMessage.addListener((message, sender) => {
  if (sender.id !== chrome.runtime.id || sender.tab?.id === undefined ||
      !message || message.type !== 'audio.revoked' || typeof message.url !== 'string' ||
      !message.url.startsWith('blob:')) return
  void correlationStore.revokeAudio(message.url, {
    tabId: sender.tab.id, frameId: sender.frameId ?? 0, documentId: sender.documentId,
  })
})

chrome.tabs.onRemoved.addListener((tabId) => {
  void correlationStore.clearTab(tabId)
})
chrome.tabs.onUpdated.addListener((tabId, change) => {
  if (change.status === 'loading') void correlationStore.clearTab(tabId)
})

const networkAudioSource = new NetworkAudioSource((candidate) => {
  if (candidate.context.tabId === null) return

  browserMessaging.sendAudioCandidateToTab(candidate.context.tabId, candidate)
})

chrome.runtime.onMessage.addListener((message: unknown, sender, respond) => {
  if (
    !message ||
    typeof message !== 'object' ||
    !('type' in message) ||
    message.type !== 'audio.resolve' ||
    !('playerId' in message) ||
    typeof message.playerId !== 'string' ||
    sender.tab?.id === undefined
  )
    return
  if (
    !sender.url ||
    !['https://www.facebook.com', 'https://www.messenger.com'].includes(new URL(sender.url).origin)
  )
    return
  const context: ExecutionContext = {
    tabId: sender.tab.id,
    frameId: sender.frameId ?? 0,
    documentId: sender.documentId,
  }
  adoptDiagnosticTrace(
    message.playerId,
    'trace' in message
      ? (message.trace as import('../shared/diagnostics').DiagnosticTrace)
      : undefined
  )
  diagnosticInfo('audio.resolve.background', {playerId: message.playerId, context})
  void resolveUniqueCandidate(message.playerId, context)
    .then((candidate) => {
      respond(
        candidate && isAllowedDownloadUrl(candidate.url)
          ? {candidate}
          : {error: 'Audio is not ready yet. Play the voice message briefly, then try again.'}
      )
    })
    .catch(() => respond({error: 'Could not locate this voice message.'}))
  return true
})

void browserStorage.getSettings().then((settings) => {
  if (settings.enabled) networkAudioSource.start()
})

browserStorage.subscribeToSettings((settings) => {
  if (settings.enabled) {
    networkAudioSource.start()
    return
  }

  networkAudioSource.stop()
})

browserMessaging.subscribeToAudioCandidates((candidate, sender) => {
  const scoped = withSenderContext(candidate, sender)
  diagnosticInfo('audio.candidate.received', {candidate: scoped})
  void correlationStore.registerAudio(scoped)
    .catch((error) => diagnosticError('correlation.register-audio.failed', error))
})

async function resolveUniqueCandidate(playerId: string, context: ExecutionContext) {
  const sources = await correlationStore.getIdentityCandidates(playerId, context)
  // Read network bytes only to resolve a small set of competing sources on demand.
  // A large set remains ambiguous rather than fetching an entire chat's media.
  if (sources.length > 1 && sources.length <= 4) {
    for (const candidate of sources) {
      if (
        candidate.source !== 'network' ||
        candidate.contentHash ||
        !isAllowedDownloadUrl(candidate.url)
      ) continue
      try {
        diagnosticInfo('audio.fingerprint.started', {playerId, url: candidate.url})
        const bytes = await readAudio(candidate.url, AbortSignal.timeout(10_000))
        await correlationStore.updateContentHash(candidate, await fingerprintAudio(bytes))
        diagnosticInfo('audio.fingerprint.completed', {
          playerId, source: candidate.source, bytes: bytes.byteLength,
        })
      } catch (error) {
        diagnosticError('audio.fingerprint.failed', error, {playerId, url: candidate.url})
      }
    }
  }
  return correlationStore.getCandidate(playerId, context, true)
}

browserMessaging.subscribeToPlayerRegistrations(async (registration, sender) => {
  adoptDiagnosticTrace(registration.playerId, registration.trace)
  await correlationStore.registerPlayer(
    registration.playerId,
    registration.durationMs,
    withSenderContext(registration, sender).context,
    registration.sourceUrl
  )
})

browserMessaging.subscribeToPlayerRemovals((message, sender) =>
  correlationStore.unregisterPlayer(message.playerId, withSenderContext(message, sender).context)
)

browserMessaging.subscribeToDownloadRequests((request, sender) => {
  adoptDiagnosticTrace(request.playerId, request.trace)
  return handleDownloadRequest(
    request.playerId,
    request.downloadFormat,
    withSenderContext(request, sender).context
  )
})

async function handleDownloadRequest(
  playerId: string,
  downloadFormat: 'original' | 'wav',
  context: ExecutionContext
): Promise<import('../messaging/download-messages').DownloadResult> {
  const operationId = `download-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
  diagnosticInfo('download.requested', {operationId, playerId, downloadFormat, context})

  const candidate = await correlationStore.getCandidate(playerId, context)
  if (!candidate) {
    diagnosticInfo('download.rejected.no-candidate', {operationId, playerId, context})
    return {success: false, error: 'Audio is not ready yet.'}
  }

  diagnosticInfo('download.candidate', {
    operationId,
    source: candidate.source,
    mimeType: candidate.mimeType,
    durationMs: candidate.durationMs,
    url: describeUrl(candidate.url),
  })

  if (!isAllowedDownloadUrl(candidate.url)) {
    diagnosticInfo('download.rejected.url', {operationId, url: describeUrl(candidate.url)})
    return {success: false, error: 'Audio URL is not allowed.'}
  }

  const filename = getDownloadFilename(downloadFormat === 'wav' ? 'audio/wav' : candidate.mimeType)

  if (downloadFormat === 'wav') {
    if (context.tabId === null) return {success: false, error: 'Active tab not found.'}

    const result = await browserMessaging.sendConvertedDownloadToTab(
      context.tabId,
      candidate.url,
      filename
    )
    diagnosticInfo('download.converted.result', {operationId, result})
    return result
  }

  if (candidate.source === 'blob') {
    if (!candidate.url.startsWith('blob:') || context.tabId === null) {
      return {success: false, error: 'Blob audio is no longer available.'}
    }

    const result = await browserMessaging.sendBlobDownloadToTab(
      context.tabId,
      candidate.url,
      filename
    )
    diagnosticInfo('download.blob.result', {operationId, result})
    return result
  }

  try {
    await browserDownloads.download(candidate.url, filename)
    diagnosticInfo('download.original.result', {operationId, success: true})
    return {success: true}
  } catch (error) {
    diagnosticError('download.original.failed', error, {
      operationId,
      url: describeUrl(candidate.url),
    })
    return {
      success: false,
      error: error instanceof Error ? error.message : 'Download failed.',
    }
  }
}

function describeUrl(url: string) {
  try {
    const parsed = new URL(url)
    return `${parsed.protocol}//${parsed.host}${parsed.pathname}`
  } catch {
    return `${url.slice(0, 100)}${url.length > 100 ? '...' : ''}`
  }
}

function withSenderContext<T extends {context: ExecutionContext}>(
  value: T,
  sender: chrome.runtime.MessageSender
): Omit<T, 'context'> & {context: ExecutionContext} {
  const senderWithDocument = sender as chrome.runtime.MessageSender & {
    documentId?: string
  }

  return {
    ...value,
    context: {
      tabId: value.context.tabId ?? sender.tab?.id ?? null,
      frameId: sender.frameId ?? value.context.frameId,
      documentId: value.context.documentId ?? senderWithDocument.documentId,
    },
  }
}
