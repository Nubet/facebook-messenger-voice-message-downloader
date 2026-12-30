/** Identifies identical encoded audio across Blob and CDN URLs without retaining its bytes. */
export async function fingerprintAudio(bytes: ArrayBuffer): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', bytes)
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('')
}
