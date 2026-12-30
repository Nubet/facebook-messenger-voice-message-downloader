/** Translate browser failures at the presentation boundary; diagnostics retain details. */
export function userErrorMessage(error: unknown, fallback: string): string {
  if (error instanceof Error) {
    if (error.name === 'QuotaExceededError')
      return 'Not enough storage. Remove a downloaded language and try again.'
    if (error.name === 'TimeoutError') return 'The operation took too long. Try again.'
    if (error.name === 'EncodingError' || error.name === 'NotSupportedError')
      return 'This audio format could not be read. Play the voice message briefly, then try again.'
    if (error instanceof TypeError)
      return 'Could not complete the request. Check your connection and try again.'
    return error.message || fallback
  }
  return fallback
}
