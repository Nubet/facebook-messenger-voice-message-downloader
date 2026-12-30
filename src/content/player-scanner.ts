import type {DetectedPlayer} from '../domain/player/detected-player'
import type {PlayerAdapter} from './dom/player-adapter'
import {diagnosticInfo} from '../shared/diagnostics'

export type PlayerDetectedHandler = (player: DetectedPlayer) => (() => void) | void

export class PlayerScanner {
  private enabled = false
  private pendingFrame: number | null = null
  private observer: MutationObserver | null = null
  private readonly pendingRoots = new Set<Element>()
  private readonly detectedRoots = new Set<HTMLElement>()
  private readonly injectedUiCleanup = new Set<() => void>()
  private readonly rootCleanup = new Map<HTMLElement, () => void>()

  constructor(
    private readonly adapter: PlayerAdapter,
    private readonly onPlayerDetected: PlayerDetectedHandler = () => {}
  ) {}

  start() {
    if (this.enabled) return

    this.enabled = true
    this.scan(document.body)
    this.observeDom()
  }

  stop() {
    if (!this.enabled) return

    this.enabled = false
    this.observer?.disconnect()
    this.observer = null

    if (this.pendingFrame !== null) {
      window.cancelAnimationFrame(this.pendingFrame)
      this.pendingFrame = null
    }

    this.pendingRoots.clear()
    this.detectedRoots.clear()
  }

  removeInjectedUi() {
    this.injectedUiCleanup.forEach((cleanup) => cleanup())
    this.injectedUiCleanup.clear()
    this.rootCleanup.clear()
  }

  private scan(root: ParentNode) {
    if (!this.enabled) return

    this.adapter.findPlayers(root).forEach((playerRoot) => {
      // A loading player can first match an outer wrapper, then an inner one.
      // Both describe the same controls and must share one registration.
      const existing = [...this.detectedRoots].find(
        (root) => root === playerRoot || root.contains(playerRoot) || playerRoot.contains(root)
      )
      if (existing) {
        if (existing !== playerRoot)
          diagnosticInfo('player.discovery.skipped', {
            reason: 'overlapping-root',
            durationMs: this.adapter.readDuration(playerRoot),
          })
        return
      }

      this.detectedRoots.add(playerRoot)
      const cleanup = this.onPlayerDetected(this.adapter.toDetectedPlayer(playerRoot))
      if (cleanup) {
        this.injectedUiCleanup.add(cleanup)
        this.rootCleanup.set(playerRoot, cleanup)
      }
    })
  }

  private observeDom() {
    this.observer = new MutationObserver((mutations) => {
      for (const root of this.detectedRoots) {
        if (root.isConnected) continue
        const cleanup = this.rootCleanup.get(root)
        cleanup?.()
        this.rootCleanup.delete(root)
        if (cleanup) this.injectedUiCleanup.delete(cleanup)
        this.detectedRoots.delete(root)
        this.pendingRoots.add(document.body)
      }
      if (!this.enabled) return

      for (const mutation of mutations) {
        for (const node of mutation.addedNodes) {
          if (node instanceof Element) this.pendingRoots.add(node)
        }
      }
      if (this.pendingFrame !== null || this.pendingRoots.size === 0) return

      this.pendingFrame = window.requestAnimationFrame(() => {
        this.pendingFrame = null
        const roots = [...this.pendingRoots]
        this.pendingRoots.clear()
        roots.forEach((element) => {
          if (element.isConnected) this.scan(element)
        })
      })
    })

    this.observer.observe(document.body, {childList: true, subtree: true})
  }
}
