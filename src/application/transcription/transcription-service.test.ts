import {describe, expect, it, vi} from 'vitest'
import {TranscriptionService} from './transcription-service'
import {LANGUAGE_MODEL, SPEECH_MODEL, modelForLanguage} from '../../domain/models/catalog'
import type {ModelRepository} from '../../domain/models/model-repository'
import type {
  TranscriptionEngine,
  TranscriptionState,
} from '../../domain/transcription/transcription'

function fixture(installed: string[] = []) {
  const states: TranscriptionState[] = []
  const repository: ModelRepository = {
    list: async () => installed.map((id) => ({id, revision: 'test', bytes: 1})),
    read: async (model) => (installed.includes(model.id) ? new ArrayBuffer(4) : null),
    install: vi.fn(),
    remove: vi.fn(),
  }
  const engine: TranscriptionEngine = {
    detect: vi.fn(async () => ({language: 'en', confidence: 0.9})),
    transcribe: vi.fn(async () => ({text: 'Hello.', language: 'en'})),
  }
  const service = new TranscriptionService(repository, engine, (state) => states.push(state))
  service.setAudio(new Float32Array(16000))
  return {service, repository, engine, states}
}

describe('local transcription', () => {
  it('requests only the selected language and speech detection for manual setup', async () => {
    const {service, states, engine} = fixture()
    await service.run('pl')
    expect(states.at(-1)).toEqual({status: 'model-required',
      modelIds: [modelForLanguage('pl')!.id, SPEECH_MODEL.id], language: 'pl'})
    expect(engine.detect).not.toHaveBeenCalled()
  })
  it('requires explicit model installation before detecting or transcribing', async () => {
    const {service, states, engine, repository} = fixture()
    await service.run('auto')
    expect(states.at(-1)).toEqual({
      status: 'model-required',
      modelIds: [LANGUAGE_MODEL.id],
      language: 'auto',
    })
    expect(engine.detect).not.toHaveBeenCalled()
    expect(repository.install).not.toHaveBeenCalled()
  })
  it('requires the detected language pack and speech detector', async () => {
    const {service, states} = fixture([LANGUAGE_MODEL.id])
    await service.run('auto')
    expect(states.at(-1)).toEqual({
      status: 'model-required',
      modelIds: [modelForLanguage('en')!.id, SPEECH_MODEL.id],
      language: 'en',
    })
  })
  it('asks for a language when detection is uncertain', async () => {
    const {service, states, engine} = fixture([LANGUAGE_MODEL.id])
    vi.mocked(engine.detect).mockResolvedValue({language: 'en', confidence: 0.2})
    await service.run('auto')
    expect(states.at(-1)).toEqual({status: 'language-required'})
  })
  it('skips detection for an explicit language and reuses installed models', async () => {
    const {service, states, engine} = fixture([modelForLanguage('en')!.id, SPEECH_MODEL.id])
    await service.run('en')
    expect(engine.detect).not.toHaveBeenCalled()
    expect(states.at(-1)).toEqual({status: 'done', result: {text: 'Hello.', language: 'en'}})
  })
  it('does not publish a late result after cancellation', async () => {
    const {service, states, engine} = fixture([modelForLanguage('en')!.id, SPEECH_MODEL.id])
    let finish!: (value: {text: string; language: string}) => void
    vi.mocked(engine.transcribe).mockImplementation(
      () =>
        new Promise((resolve) => {
          finish = resolve
        })
    )
    const running = service.run('en')
    await vi.waitFor(() => expect(engine.transcribe).toHaveBeenCalled())
    service.release()
    finish({text: 'Old result', language: 'en'})
    await running
    expect(states.at(-1)).toEqual({status: 'idle'})
  })
})
