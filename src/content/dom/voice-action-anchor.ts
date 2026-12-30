/** Messenger exposes a transparent bubble over a gradient, surrounded by opaque masks.
 * Its empty block footer is the safe place for controls without extending the gradient. */
export function voiceActionContainer(playerShell: HTMLElement): HTMLElement | null {
  let candidate: HTMLElement | null = playerShell.parentElement
  for (let depth = 0; candidate && depth < 12; depth++, candidate = candidate.parentElement) {
    if (candidate === document.body || candidate.getAttribute('role') === 'article'
      || candidate.getAttribute('role') === 'row') break
    if (candidate.querySelectorAll('[role="slider"][aria-valuemax]').length > 1) break
    const footer = candidate.lastElementChild
    if (!(footer instanceof HTMLElement) || footer.contains(playerShell)) continue
    if (getComputedStyle(candidate).display !== 'block') continue
    if (footer.textContent?.trim() || footer.querySelector('button, input, audio, video, [role="slider"]')) continue
    const color = getComputedStyle(footer).backgroundColor
    const transparent = color === '' || color === 'transparent'
      || /(?:,\s*0|\/\s*0%?)\s*\)$/.test(color)
    if (!transparent) return footer
  }
  return null
}
