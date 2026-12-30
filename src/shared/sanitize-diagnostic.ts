/** Stable source identity without retaining media paths or signed query strings. */
export function diagnosticSource(url: string) {
  if (/^(?:https?:|blob:)\/\/[a-zA-Z0-9.-]+\/\[source-[a-f0-9]+\]$/.test(url)) return url
  let hash = 2166136261
  for (const char of url) hash = Math.imul(hash ^ char.charCodeAt(0), 16777619)
  try {
    const parsed = new URL(url)
    return `${parsed.protocol}//${parsed.hostname || 'local'}/[source-${(hash >>> 0).toString(16)}]`
  } catch {
    return '[invalid-url]'
  }
}
export function sanitizeDiagnostic(value: unknown, depth = 0): unknown {
  if (depth > 5) return '[depth-limit]'
  if (typeof value === 'string')
    return value.replace(/(?:https?:\/\/|blob:)[^\s"'<>]+/g, diagnosticSource).slice(0, 1000)
  if (value == null || typeof value === 'number' || typeof value === 'boolean') return value
  if (ArrayBuffer.isView(value) || value instanceof ArrayBuffer || value instanceof Blob)
    return '[binary omitted]'
  if (Array.isArray(value))
    return value.slice(0, 20).map((item) => sanitizeDiagnostic(item, depth + 1))
  if (typeof value === 'object')
    return Object.fromEntries(
      Object.entries(value)
        .slice(0, 30)
        .map(([key, item]) => [
          key,
          /^(audio|pcm|transcript|text|body|blobData|token|cookie|authorization)$/i.test(key)
            ? '[omitted]'
            : sanitizeDiagnostic(item, depth + 1),
        ])
    )
  return undefined
}
