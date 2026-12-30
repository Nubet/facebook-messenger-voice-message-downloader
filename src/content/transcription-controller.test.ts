import {beforeEach, describe, expect, it, vi} from 'vitest'
import type {VoiceActions} from './ui/transcription-panel'
import {INITIAL_RUNTIME, type RuntimeSnapshot} from '../messaging/transcription-messages'
import type {DetectedPlayer} from '../domain/player/detected-player'

const test = vi.hoisted(() => ({
  receive: (_snapshot: RuntimeSnapshot) => {},
  command: vi.fn(),
  resolve: vi.fn(),
  read: vi.fn(),
  views: [] as {actions: VoiceActions; update: ReturnType<typeof vi.fn>; dispose: ReturnType<typeof vi.fn>}[],
}))
vi.mock('../infrastructure/browser/transcription-runtime-client', () => ({
  TranscriptionRuntimeClient: class {
    started = true
    subscribe(callback: typeof test.receive) { test.receive = callback; return vi.fn() }
    command = test.command
    dispose = vi.fn()
  },
}))
vi.mock('../infrastructure/browser/browser-audio-resolver', () => ({resolvePlayerAudio: test.resolve}))
vi.mock('../infrastructure/audio/audio-reader', () => ({readAudio: test.read}))
vi.mock('../infrastructure/browser/transcription-settings', () => ({
  transcriptionSettings: {getLanguage: async () => 'auto', subscribe: () => vi.fn()},
}))
vi.mock('./ui/transcription-panel', () => ({
  injectVoiceActions: (_target: unknown, _download: unknown, actions: VoiceActions) => {
    const view = {actions, update: vi.fn(), hide: vi.fn(), dispose: vi.fn(), setLanguage: vi.fn()}
    test.views.push(view)
    return view
  },
}))
import {ContentTranscriptionController} from './transcription-controller'

const result = {text: 'Example transcript', language: 'pl'}
function player(): DetectedPlayer {
  return {root: {isConnected: true} as HTMLElement, injectionTarget: {} as HTMLElement, durationMs: 5000}
}
const complete = () => test.receive({...INITIAL_RUNTIME, transcription: {status: 'done', result}})
const prepareCalls = () => test.command.mock.calls.filter(([command]) => command.type === 'prepare')

beforeEach(() => {
  vi.clearAllMocks()
  test.views.length = 0
  test.resolve.mockResolvedValue('https://audio.fbcdn.net/example')
  test.read.mockResolvedValue(new ArrayBuffer(16))
  test.command.mockImplementation(async (command) => {
    if (command.type === 'release') test.receive(INITIAL_RUNTIME)
  })
})

describe('transcription continuity in a virtualized chat', () => {
  it('reopens a result after the player remounts without running the engine again', async () => {
    const controller = new ContentTranscriptionController()
    const detach = controller.attachPlayer('old', player(), vi.fn())
    await test.views[0].actions.start('pl', true)
    complete()
    detach()
    controller.attachPlayer('replacement', player(), vi.fn())
    expect(await test.views[1].actions.start('pl', true)).toEqual(result)
    expect(prepareCalls()).toHaveLength(1)
    test.views[1].update.mockClear()
    // Model-storage refreshes must not overwrite an independently cached result.
    test.receive(INITIAL_RUNTIME)
    expect(test.views[1].update).not.toHaveBeenCalled()
    controller.dispose()
  })

  it('does not reuse text for a different source or an explicit rerun', async () => {
    const controller = new ContentTranscriptionController()
    controller.attachPlayer('first', player(), vi.fn())
    await test.views[0].actions.start('pl', true)
    complete()
    await test.views[0].actions.start('en', false)
    expect(prepareCalls()).toHaveLength(2)
    test.resolve.mockResolvedValue('https://audio.fbcdn.net/different')
    controller.attachPlayer('second', player(), vi.fn())
    expect(await test.views[1].actions.start('pl', true)).toBeUndefined()
    expect(prepareCalls()).toHaveLength(3)
    controller.dispose()
  })

  it('finishes reading and retains the result when scrolling removes the player', async () => {
    const controller = new ContentTranscriptionController()
    const message = player()
    const detach = controller.attachPlayer('old', message, vi.fn())
    test.resolve.mockResolvedValue('blob:example')
    let finish!: (bytes: ArrayBuffer) => void
    test.read.mockImplementationOnce(() => new Promise<ArrayBuffer>((resolve) => { finish = resolve }))
    const running = test.views[0].actions.start('pl', true)
    await vi.waitFor(() => expect(test.read).toHaveBeenCalled())
    detach()
    finish(new ArrayBuffer(16))
    await running
    expect(prepareCalls()).toHaveLength(1)
    complete()
    controller.attachPlayer('replacement', player(), vi.fn())
    expect(await test.views[1].actions.start('pl', true)).toEqual(result)
    controller.dispose()
  })

  it('does not start decoding after explicit cancellation of a pending read', async () => {
    const controller = new ContentTranscriptionController()
    controller.attachPlayer('first', player(), vi.fn())
    test.resolve.mockResolvedValue('blob:example')
    let finish!: (bytes: ArrayBuffer) => void
    test.read.mockImplementationOnce(() => new Promise<ArrayBuffer>((resolve) => { finish = resolve }))
    const running = test.views[0].actions.start('pl', true)
    await vi.waitFor(() => expect(test.read).toHaveBeenCalled())
    test.views[0].actions.cancel()
    finish(new ArrayBuffer(16))
    await running
    expect(prepareCalls()).toHaveLength(0)
    controller.dispose()
  })
})
