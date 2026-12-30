import entries from './catalog.json'

export const MODEL_REVISION = 'c2e03f26442ab2e4b9e14c3919a85eede2f86d84'
export const MODEL_BASE_URL = `https://raw.githubusercontent.com/dkaraush/tinyasr/${MODEL_REVISION}/`
export type ModelDescriptor = {
  id: string
  name: string
  languages: string[]
  path: string
  bytes: number
  gitBlob: string
}
export const MODELS: readonly ModelDescriptor[] = entries
export const SPEECH_MODEL = MODELS[1]
export const LANGUAGE_MODEL = MODELS[0]
export const LANGUAGE_MODELS = MODELS.filter((model) => model.languages.length > 0)
export function modelForLanguage(language: string) {
  return LANGUAGE_MODELS.find((model) => model.languages.includes(language))
}
export function modelsForLanguage(language: string): readonly ModelDescriptor[] {
  if (language === 'auto') return [LANGUAGE_MODEL]
  const model = modelForLanguage(language)
  return model ? [model, SPEECH_MODEL] : []
}
export function languageName(language: string): string {
  const aliases: Record<string, string> = {
    sr_latn: 'Serbian (Latin)',
    'no-Bokmål': 'Norwegian (Bokmål)',
    'no-Nynorsk': 'Norwegian (Nynorsk)',
    'uz-Latin-Russian': 'Uzbek (Latin, Russian)',
    'ku-Kurmanji': 'Kurdish (Kurmanji)',
    'ku-Sorani': 'Kurdish (Sorani)',
    ba: 'Bashkir',
    'ar-Levantine': 'Arabic (Levantine)',
    'ar-Gulf': 'Arabic (Gulf)',
  }
  if (aliases[language]) return aliases[language]
  try {
    return new Intl.DisplayNames(['en'], {type: 'language'}).of(language) ?? language
  } catch {
    return language
  }
}
export const AUDIO_LANGUAGES = [...new Set(LANGUAGE_MODELS.flatMap((model) => model.languages))]
  .map((code) => ({code, name: languageName(code)}))
  .sort((a, b) => a.name.localeCompare(b.name, 'en'))
export function formatBytes(bytes: number) {
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`
}
