// Runs in the page world. Read only the audio ref belonging to these controls.
export function readPlayerSource(root: Element): string | undefined {
  const slider = root.querySelector('[role="slider"]') ?? root
  const key = Object.keys(slider).find((key) => key.startsWith('__reactFiber$'))
  if (!key) return undefined
  type Fiber = {stateNode?: unknown; memoizedProps?: {audioEl?: {current?: HTMLMediaElement}}; return?: Fiber}
  let fiber = (slider as unknown as Record<string, Fiber>)[key]
  for (let depth = 0; fiber && depth < 10; depth++, fiber = fiber.return!) {
    if (fiber.stateNode instanceof Element &&
        fiber.stateNode.querySelectorAll('[role="slider"]').length > 1) return undefined
    const audio = fiber.memoizedProps?.audioEl?.current
    if (audio instanceof HTMLMediaElement) return audio.currentSrc || audio.src || undefined
    // Never inspect a shared message list or sibling component.
    if (fiber.memoizedProps && 'messages' in fiber.memoizedProps) break
  }
  return undefined
}

// The isolated world cannot read React refs; use a bounded page-world request.
export function resolvePlayerSource(root: HTMLElement): Promise<string | undefined> {
  const requestId = crypto.randomUUID()
  root.setAttribute('data-fvm-source-request', requestId)
  return new Promise((resolve) => {
    const finish = (source?: string) => {
      clearTimeout(timer)
      window.removeEventListener('message', receive)
      if (root.getAttribute('data-fvm-source-request') === requestId)
        root.removeAttribute('data-fvm-source-request')
      resolve(source)
    }
    const receive = (event: MessageEvent) => {
      if (event.source !== window || event.data?.type !== 'fvm.player-source-result' ||
          event.data.requestId !== requestId) return
      finish(typeof event.data.url === 'string' ? event.data.url : undefined)
    }
    const timer = setTimeout(() => finish(), 500)
    window.addEventListener('message', receive)
    window.postMessage({type: 'fvm.player-source', requestId}, '*')
  })
}
