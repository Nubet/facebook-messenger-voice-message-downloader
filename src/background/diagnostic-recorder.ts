import {
  DIAGNOSTICS_AVAILABLE,
  initializeDiagnostics,
  type DiagnosticRecord,
} from '../shared/diagnostics'
import {sanitizeDiagnostic} from '../shared/sanitize-diagnostic'
import {isRecord} from '../shared/is-record'

const KEY = 'developmentDiagnostics'
const LIMIT = 1500
const MAX_BYTES = 2_000_000

export function registerDiagnosticRecorder() {
  if (!DIAGNOSTICS_AVAILABLE) return
  let records: Array<DiagnosticRecord & {sequence: number; sender?: unknown}> = []
  let sequence = 0
  let dropped = 0
  let persistenceError: string | null = null
  let loadFailed = false
  let timer: ReturnType<typeof setTimeout> | null = null
  let queue = new Promise<Record<string, any>>((resolve, reject) => {
    chrome.storage.local.get(KEY, (values) => {
      const error = chrome.runtime.lastError
      if (error) reject(new Error(error.message))
      else resolve(values)
    })
  })
    .then((result) => {
      const stored = result[KEY]
      if (stored?.schemaVersion === 1 && Array.isArray(stored.records)) {
        records = stored.records.slice(-LIMIT)
        sequence = stored.sequence ?? 0
        dropped = stored.dropped ?? 0
      }
    })
    .catch(() => {
      loadFailed = true
      persistenceError = 'Could not load persisted logs. Existing logs were left unchanged.'
    })
  const flush = async () => {
    if (timer) {
      clearTimeout(timer)
      timer = null
    }
    if (loadFailed) return
    try {
      await new Promise<void>((resolve, reject) => {
        chrome.storage.local.set({[KEY]: {schemaVersion: 1, sequence, dropped, records}}, () => {
          const error = chrome.runtime.lastError
          if (error) reject(new Error(error.message))
          else resolve()
        })
      })
      persistenceError = null
    } catch {
      persistenceError = 'Local storage write failed. This report includes the in-memory events.'
    }
  }
  const append = (incoming: DiagnosticRecord[], sender?: unknown) => {
    queue = queue
      .then(() => {
        for (const record of incoming.slice(0, 30)) {
          if (
            !isRecord(record) ||
            typeof record.name !== 'string' ||
            typeof record.traceId !== 'string'
          )
            continue
          const safe = sanitizeDiagnostic(record) as DiagnosticRecord
          const entry = {...safe, sequence: ++sequence, sender}
          if (JSON.stringify(entry).length > 12000) {
            dropped++
            continue
          }
          records.push(entry)
        }
        while (records.length > LIMIT) {
          records.shift()
          dropped++
        }
        while (JSON.stringify(records).length > MAX_BYTES) {
          records.shift()
          dropped++
        }
        if (!timer)
          timer = setTimeout(() => {
            queue = queue.then(flush).catch(() => {})
          }, 250)
      })
      .catch(() => {})
  }
  chrome.runtime.onMessage.addListener((message: unknown, sender, respond) => {
    if (!isRecord(message) || sender.id !== chrome.runtime.id) return
    if (message.type === 'diagnostics.append' && Array.isArray(message.records)) {
      append(message.records, {
        tabId: sender.tab?.id,
        frameId: sender.frameId,
        documentId: sender.documentId,
      })
      return
    }
    // Export/clear is available only to our popup/extension pages, never to a web page.
    if (sender.tab || !sender.url?.startsWith(chrome.runtime.getURL(''))) return
    if (message.type === 'diagnostics.export') {
      queue = queue
        .then(flush)
        .then(() => {
          respond({
            schemaVersion: 1,
            exportedAt: new Date().toISOString(),
            extensionVersion: chrome.runtime.getManifest().version,
            browser: navigator.userAgent,
            diagnosticsEnabled: true,
            dropped,
            persistenceError,
            sequence,
            records: [...records].sort(
              (a, b) => a.startTime - b.startTime || a.sequence - b.sequence
            ),
          })
        })
        .catch(() => respond({error: 'Could not export diagnostic logs.'}))
      return true
    }
    if (message.type === 'diagnostics.clear') {
      queue = queue
        .then(async () => {
          loadFailed = false
          records = []
          dropped = 0
          await flush()
          if (persistenceError) throw new Error('Could not clear persisted logs.')
          respond({success: true})
        })
        .catch(() => respond({error: 'Could not clear logs.'}))
      return true
    }
  })
  initializeDiagnostics('background', append)
}
