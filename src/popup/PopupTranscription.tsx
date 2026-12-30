import {useEffect, useState} from 'react'
import {TranscriptionSettings, type ModelControls} from '../ui/ModelSettings'
import {
  INITIAL_RUNTIME,
  type ModelCommand,
  type RuntimeSnapshot,
} from '../messaging/transcription-messages'

class PopupModelControls implements ModelControls {
  private snapshot = INITIAL_RUNTIME
  private listeners = new Set<(snapshot: RuntimeSnapshot) => void>()
  constructor(private port: chrome.runtime.Port) {
    port.onMessage.addListener((message: {snapshot?: RuntimeSnapshot; error?: string}) => {
      if (message.snapshot) this.snapshot = message.snapshot
      if (message.error)
        this.snapshot = {...this.snapshot, modelTask: {status: 'error', message: message.error}}
      this.listeners.forEach((listener) => listener(this.snapshot))
    })
    port.onDisconnect.addListener(() => {
      this.snapshot = {
        ...this.snapshot,
        modelTask: {
          status: 'error',
          message: 'Messenger was closed or reloaded. Reopen this popup to reconnect.',
        },
      }
      this.listeners.forEach((listener) => listener(this.snapshot))
    })
    port.postMessage({type: 'snapshot'})
  }
  getSnapshot = () => this.snapshot
  subscribe = (listener: (snapshot: RuntimeSnapshot) => void) => {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }
  command = async (command: ModelCommand) => {
    this.port.postMessage(command)
  }
  dispose() {
    this.port.disconnect()
    this.listeners.clear()
  }
}

export function PopupTranscription() {
  const [controls, setControls] = useState<PopupModelControls | null>(null)
  useEffect(() => {
    let active = true,
      client: PopupModelControls | null = null
    chrome.tabs.query({active: true, currentWindow: true}, (tabs) => {
      if (!active || chrome.runtime.lastError) return
      const tab = tabs[0]
      if (!tab?.id || !tab.url || !/^https:\/\/www\.(facebook|messenger)\.com\//.test(tab.url))
        return
      client = new PopupModelControls(
        chrome.tabs.connect(tab.id, {name: 'transcription-models', frameId: 0})
      )
      setControls(client)
    })
    return () => {
      active = false
      client?.dispose()
    }
  }, [])
  return <TranscriptionSettings controls={controls} />
}
