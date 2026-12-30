import {modelForLanguage} from '../../domain/models/catalog'
const KEY = 'transcriptionLanguage'
export const transcriptionSettings = {
  subscribe(listener: () => void) {
    const changed = (changes: {[key: string]: chrome.storage.StorageChange}, area: string) => {
      if (area === 'local' && changes[KEY]) listener()
    }
    chrome.storage.onChanged.addListener(changed)
    return () => chrome.storage.onChanged.removeListener(changed)
  },
  async getLanguage(): Promise<string> {
    return new Promise((resolve, reject) =>
      chrome.storage.local.get(KEY, (values) => {
        if (chrome.runtime.lastError) {
          reject(new Error('Could not load audio language.'))
          return
        }
        const value: unknown = values[KEY]
        resolve(typeof value === 'string' && modelForLanguage(value) ? value : 'auto')
      })
    )
  },
  async setLanguage(language: string): Promise<void> {
    return new Promise((resolve, reject) =>
      chrome.storage.local.set({[KEY]: language}, () => {
        if (chrome.runtime.lastError) reject(new Error('Could not save audio language.'))
        else resolve()
      })
    )
  },
}
