import type {InstalledModel} from '../domain/models/model-repository'
import type {DiagnosticTrace} from '../shared/diagnostics'
import type {ModelTask} from '../domain/models/model-task'
import type {TranscriptionState} from '../domain/transcription/transcription'
import {isRecord} from '../shared/is-record'
import {MODELS, modelForLanguage} from '../domain/models/catalog'
import {isAllowedDownloadUrl} from '../domain/download/download-policy'

export type RuntimeSnapshot = {
  transcription: TranscriptionState
  installed: InstalledModel[]
  modelsLoaded: boolean
  modelTask: ModelTask
}
export const INITIAL_RUNTIME: RuntimeSnapshot = {
  transcription: {status: 'idle'},
  installed: [],
  modelsLoaded: false,
  modelTask: {status: 'idle'},
}
export type RuntimeCommand =
  | {type: 'snapshot'}
  | {type: 'prepare'; audio: ArrayBuffer | string; language: string; trace?: DiagnosticTrace}
  | {type: 'run'; language: string}
  | {type: 'cancel'}
  | {type: 'release'}
  | {type: 'install'; ids: string[]; resume: boolean; language?: string}
  | {type: 'cancel-install'}
  | {type: 'remove'; id: string}

export type ModelCommand = Extract<
  RuntimeCommand,
  {type: 'snapshot' | 'install' | 'cancel-install' | 'remove'}
>
export function isRuntimeCommand(value: unknown): value is RuntimeCommand {
  if (!isRecord(value)) return false
  switch (value.type) {
    case 'snapshot':
    case 'cancel':
    case 'release':
    case 'cancel-install':
      return true
    case 'run':
      return validLanguage(value.language)
    case 'prepare':
      return (
        validLanguage(value.language) &&
        ((value.audio instanceof ArrayBuffer && value.audio.byteLength <= 64 * 1024 * 1024) ||
          (typeof value.audio === 'string' &&
            value.audio.startsWith('https:') &&
            isAllowedDownloadUrl(value.audio)))
      )
    case 'remove':
      return MODELS.some((model) => model.id === value.id)
    case 'install':
      return (
        typeof value.resume === 'boolean' &&
        (value.language === undefined || validLanguage(value.language)) &&
        Array.isArray(value.ids) &&
        value.ids.length > 0 &&
        value.ids.length <= MODELS.length &&
        value.ids.every((id) => MODELS.some((model) => model.id === id))
      )
    default:
      return false
  }
}
function validLanguage(language: unknown) {
  return typeof language === 'string' && (language === 'auto' || !!modelForLanguage(language))
}
