import {describe, expect, it} from 'vitest'
import {diagnosticSource, sanitizeDiagnostic} from './sanitize-diagnostic'

describe('diagnostic data minimization', () => {
  it('keeps source identity stable through multiple redaction boundaries', () => {
    const source = diagnosticSource('https://cdn.fbcdn.net/private/path?token=SECRET')
    expect(diagnosticSource(source)).toBe(source)
    expect(sanitizeDiagnostic({url: source})).toEqual({url: source})
    expect(source).not.toContain('private')
    expect(source).not.toContain('SECRET')
  })
  it('omits binary data, text and credentials recursively and bounds long values', () => {
    const safe = sanitizeDiagnostic({
      nested: {pcm: new Float32Array(2), transcript: 'private', authorization: 'secret'},
      bytes: new Uint8Array(2),
      message: 'x'.repeat(2000),
    }) as any
    expect(safe.nested).toEqual({
      pcm: '[omitted]',
      transcript: '[omitted]',
      authorization: '[omitted]',
    })
    expect(safe.bytes).toBe('[binary omitted]')
    expect(safe.message).toHaveLength(1000)
  })
})

// Regression: a redacted-looking suffix must not bypass credential removal.
it('redacts credentials and extra paths before a source marker', () => {
  const result = JSON.stringify(sanitizeDiagnostic('https://user:secret@example.com/private/[source-abcd]'))
  expect(result).not.toContain('secret')
  expect(result).not.toContain('private')
})
