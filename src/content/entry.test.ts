import {afterEach, expect, it, vi} from 'vitest'
import initial from './entry'
import type {DetectedPlayer} from '../domain/player/detected-player'
const state = vi.hoisted(() => ({
  events: [] as string[],
  detect: null as null | ((player: DetectedPlayer) => () => void),
  resolve: null as null | ((source: string) => void),
  register: vi.fn(),
  remove: vi.fn(),
}))
vi.mock('./dom/get-player-adapter', () => ({getPlayerAdapter: () => ({})}))
vi.mock('./media/player-source', () => ({resolvePlayerSource: () => new Promise<string>((resolve) => {state.resolve = resolve})}))
vi.mock('./player-scanner', () => ({PlayerScanner: class {
  constructor(_adapter: unknown, detect: typeof state.detect) {state.detect = detect}
  start() {state.events.push('scan')}; stop() {}; removeInjectedUi() {}
}}))
vi.mock('./media/blob-audio-source', () => ({BlobAudioSource: class {
  start() {state.events.push('capture')}; stop() {}
}}))
vi.mock('./transcription-controller', () => ({ContentTranscriptionController: class {
  attachPlayer() {return () => {}}; cancel() {}; dispose() {}
}}))
vi.mock('./content-lifecycle', () => ({startContentLifecycle: (pipeline: {start(): void; stop(): void}) => {
  pipeline.start(); return () => pipeline.stop()
}}))
vi.mock('../infrastructure/browser/browser-messaging', () => ({browserMessaging: {
  sendPlayerRegistration: state.register, sendPlayerRemoval: state.remove,
  subscribeToAudioCandidates: () => () => {}, subscribeToBlobDownloads: () => () => {},
  subscribeToConvertedDownloads: () => () => {},
}}))
vi.mock('../shared/diagnostics', () => ({initializeDiagnostics() {}, diagnosticInfo() {}, diagnosticError() {}}))
afterEach(() => {vi.unstubAllGlobals(); vi.clearAllMocks(); state.events.length = 0})
it('enables capture before scanning and ignores a late lookup after teardown of a connected root', async () => {
  vi.stubGlobal('location', {hostname: 'www.messenger.com'})
  const stop = initial()
  expect(state.events).toEqual(['capture', 'scan'])
  const teardown = state.detect!({root: {isConnected: true, querySelectorAll: () => []}} as unknown as DetectedPlayer)
  teardown()
  state.resolve!('https://cdn.fbsbx.com/voice.ogg')
  await Promise.resolve()
  expect(state.register).not.toHaveBeenCalled()
  expect(state.remove).toHaveBeenCalledOnce()
  stop()
})

it('passes an available exact source to player registration', async () => {
  vi.stubGlobal('location', {hostname: 'www.messenger.com'})
  const stop = initial()
  const teardown = state.detect!({root: {isConnected: true, querySelectorAll: () => []}, durationMs: 4000} as unknown as DetectedPlayer)
  state.resolve!('https://cdn.fbsbx.com/voice.ogg')
  await Promise.resolve()
  expect(state.register).toHaveBeenCalledWith(expect.objectContaining({sourceUrl: 'https://cdn.fbsbx.com/voice.ogg'}))
  teardown()
  stop()
})
