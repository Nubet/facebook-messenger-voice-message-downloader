import {afterEach, describe, expect, it, vi} from 'vitest'

afterEach(() => {
  vi.unstubAllGlobals()
  vi.resetModules()
})

async function setup(enabled: boolean, readFails = false) {
  vi.resetModules()
  vi.stubGlobal('__FVM_DIAGNOSTICS__', enabled)
  let handler: (
    message: unknown,
    sender: unknown,
    respond: (value: any) => void
  ) => unknown = () => {}
  const saved: Record<string, unknown> = {}
  const addListener = vi.fn((listener) => {
    handler = listener
  })
  vi.stubGlobal('chrome', {
    runtime: {
      id: 'test',
      getManifest: () => ({version: '1.0.1'}),
      getURL: (path: string) => `chrome-extension://test/${path}`,
      onMessage: {addListener},
      sendMessage: vi.fn(),
    },
    storage: {
      local: {
        get: vi.fn((_key, callback) => {
          if (readFails) Object.assign(chrome.runtime, {lastError: {message: 'Read failed'}})
          callback(saved)
          Object.assign(chrome.runtime, {lastError: undefined})
        }),
        set: vi.fn((values, callback) => { Object.assign(saved, values); callback() }),
      },
    },
  })
  const {registerDiagnosticRecorder} = await import('./diagnostic-recorder')
  registerDiagnosticRecorder()
  const diagnostics = await import('../shared/diagnostics')
  const command = (
    type: string,
    sender = {id: 'test', url: 'chrome-extension://test/action/index.html'}
  ) => new Promise<any>((resolve) => handler({type}, sender, resolve))
  return {diagnostics, command, addListener, saved, handler}
}

describe('local development diagnostics', () => {
  it('exports correlated OpenTelemetry spans with redacted attributes and errors', async () => {
    const {diagnostics, command} = await setup(true)
    const operation = diagnostics.startDiagnosticSpan('download.operation', {playerId: 'player-1'})
    diagnostics.adoptDiagnosticTrace('player-1', operation.trace)
    diagnostics.diagnosticInfo('audio.resolve', {
      playerId: 'player-1',
      url: 'https://cdn.fbcdn.net/private-message?token=SECRET',
      audio: new Uint8Array([1, 2]),
      transcript: 'PRIVATE TEXT',
    })
    diagnostics.diagnosticError(
      'audio.failed',
      new Error('Failed https://cdn.fbcdn.net/audio?token=SECRET'),
      {playerId: 'player-1'}
    )
    operation.end()
    let report: any
    await vi.waitFor(async () => {
      report = await command('diagnostics.export')
      expect(report.records.some((r: any) => r.name === 'audio.failed')).toBe(true)
    })
    const child = report.records.find((r: any) => r.name === 'audio.resolve')
    expect(child.traceId).toBe(operation.trace!.traceId)
    expect(child.parentSpanId).toBe(operation.trace!.spanId)
    expect(child.sender).toBeUndefined()
    expect(JSON.stringify(report)).not.toContain('SECRET')
    expect(JSON.stringify(report)).not.toContain('PRIVATE TEXT')
    expect(report.records.find((r: any) => r.name === 'audio.failed').status).toBe(2)
    expect(child.attributes.url).toContain('[source-')
    await command('diagnostics.clear')
    expect((await command('diagnostics.export')).records).toHaveLength(0)
  })
  it('keeps bounded logs and refuses content-script export requests', async () => {
    const {handler, command} = await setup(true)
    const respond = vi.fn()
    handler(
      {type: 'diagnostics.export'},
      {id: 'test', tab: {id: 1}, url: 'https://www.messenger.com/'},
      respond
    )
    expect(respond).not.toHaveBeenCalled()
    for (let batch = 0; batch < 52; batch++)
      handler(
        {
          type: 'diagnostics.append',
          records: Array.from({length: 30}, () => ({
            name: 'test',
            traceId: 'a'.repeat(32),
            spanId: 'b'.repeat(16),
            startTime: Date.now(),
            durationMs: 0,
            attributes: {},
            events: [],
          })),
        },
        {id: 'test', tab: {id: 1}},
        () => {}
      )
    const report = await command('diagnostics.export')
    expect(report.records.length).toBeLessThanOrEqual(1500)
    expect(report.dropped).toBeGreaterThan(0)
    await command('diagnostics.clear')
  })
  it('does not register or collect anything in a release build, even if old settings enabled diagnostics', async () => {
    const {diagnostics, addListener, saved} = await setup(false)
    diagnostics.initializeDiagnostics('content')
    diagnostics.diagnosticInfo('should-not-record', {diagnostics: true})
    diagnostics.startDiagnosticSpan('should-not-trace').end()
    expect(addListener).not.toHaveBeenCalled()
    expect(saved).toEqual({})
  })
  it('does not overwrite persisted logs after a failed startup read', async () => {
    const {diagnostics, command} = await setup(true, true)
    diagnostics.diagnosticInfo('in-memory')
    const report = await command('diagnostics.export')
    expect(report.persistenceError).toContain('Could not load persisted logs')
    expect(chrome.storage.local.set).not.toHaveBeenCalled()
    await command('diagnostics.clear')
    expect(chrome.storage.local.set).toHaveBeenCalled()
  })
  it('can export in-memory events even if browser storage is full', async () => {
    const {diagnostics, command} = await setup(true)
    vi.mocked(chrome.storage.local.set).mockImplementationOnce((_values, callback: any) => {
      Object.assign(chrome.runtime, {lastError: {message: 'Quota exceeded'}})
      callback()
      Object.assign(chrome.runtime, {lastError: undefined})
    })
    diagnostics.diagnosticInfo('audio.resolve.failed')
    const report = await command('diagnostics.export')
    expect(report.persistenceError).toContain('Local storage write failed')
    expect(report.records.length).toBeGreaterThan(0)
    await command('diagnostics.clear')
  })
})
