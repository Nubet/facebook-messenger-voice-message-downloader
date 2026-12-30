import {isRecord} from '../shared/is-record'

const PARENT_ORIGINS = ['https://www.facebook.com', 'https://www.messenger.com']

/** Deliver the bootstrap secret through extension messaging, never through page DOM. */
export function registerTranscriptionHosts() {
  const pending = new Map<number, {token: string; createdAt: number}>()
  chrome.runtime.onMessage.addListener((message: unknown, sender, respond) => {
    if (!isRecord(message) || sender.id !== chrome.runtime.id || sender.tab?.id === undefined)
      return
    if (message.type === 'transcription.host-register') {
      if (
        sender.frameId !== 0 ||
        !sender.url ||
        !PARENT_ORIGINS.includes(new URL(sender.url).origin) ||
        typeof message.token !== 'string' ||
        message.token.length !== 36
      )
        return
      for (const [tab, record] of pending)
        if (Date.now() - record.createdAt > 15000) pending.delete(tab)
      pending.set(sender.tab.id, {token: message.token, createdAt: Date.now()})
      respond({success: true})
    } else if (message.type === 'transcription.host-claim') {
      if (
        sender.url !== chrome.runtime.getURL('transcription-runtime/index.html') ||
        sender.frameId === 0
      )
        return
      const record = pending.get(sender.tab.id)
      pending.delete(sender.tab.id)
      respond(
        record && Date.now() - record.createdAt < 15000
          ? {token: record.token}
          : {error: 'Transcription host expired.'}
      )
    }
  })
}
