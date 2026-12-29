import { clamp } from 'es-toolkit'

import type { SceneNode } from '@open-pencil/scene-graph'
import type { Size, Vector } from '@open-pencil/scene-graph/primitives'
import {
  isScreen,
  pageFlows,
  pageLinks,
  pageScreens,
  reachableScreens,
  screenOf
} from '@open-pencil/scene-graph/prototype'

import { nextFrame } from '#core/editor/next-frame'
import type { EditorContext, PrototypeViewSettings } from '#core/editor/types'
import type { SlidePlacement } from '#core/present/draw'
import { presentedFrames } from '#core/present/player'
import {
  panRange,
  placePlayed,
  playedDevice,
  shownArea,
  type PlayedView,
  type PrototypeSizing
} from '#core/prototype/device'
import {
  createPrototypePlayer,
  type ClickResult,
  type PrototypePlayer
} from '#core/prototype/player'
import type { PrototypeHotspot, PrototypeScene } from '#core/prototype/scene'

/** A device in the window's middle. */
const CENTERED: Readonly<Vector> = Object.freeze({ x: 0, y: 0 })

/** Seconds on a clock that only moves forwards. */
function seconds(): number {
  return performance.now() / 1000
}

/**
 * Playing the current page's prototype: the player, the frames it draws while something moves, and
 * the timer of what happens by itself. `state.prototype` says where it is.
 */
export function createPrototypePlayActions(ctx: EditorContext) {
  let player: PrototypePlayer | null = null
  let cancelFrame: (() => void) | null = null
  let timer: ReturnType<typeof setTimeout> | null = null
  /** The size of the window it plays in, once that is known. */
  let fitted: Size | null = null
  /** How far a device larger than the window is moved in it. */
  let pan: Vector = CENTERED

  function halt(): void {
    cancelFrame?.()
    cancelFrame = null
    if (timer !== null) clearTimeout(timer)
    timer = null
  }

  /** Tells the status which screen is on show, when that changed. */
  function report(): void {
    const status = ctx.state.prototype
    if (!player || !status || status.screenId === player.screenId) return
    ctx.state.prototype = { ...status, screenId: player.screenId }
  }

  /** Draws frames while something moves, and waits for what is next to happen by itself. */
  function schedule(): void {
    halt()
    const current = player
    if (!current) return
    const now = seconds()
    current.tick(now)
    report()
    ctx.requestRepaint()
    if (current.animating(now)) {
      cancelFrame = nextFrame(() => {
        cancelFrame = null
        schedule()
      })
      return
    }
    const due = current.dueAt()
    if (due === null) return
    timer = setTimeout(
      () => {
        timer = null
        schedule()
      },
      Math.max(0, (due - now) * 1000)
    )
  }

  /**
   * The screen Present starts at: the selected one, the start of the flow a selected layer's
   * screen is in or that screen itself, else the page's first flow, else its first screen.
   */
  function startingScreen(): string | null {
    const pageId = ctx.state.currentPageId
    const flows = pageFlows(ctx.graph, pageId)
    for (const id of ctx.state.selectedIds) {
      const screen = screenOf(ctx.graph, id)
      if (!screen) continue
      if (screen.id === id) return id
      const flow = flows.find((start) => reachableScreens(ctx.graph, start.id).has(screen.id))
      return flow?.id ?? screen.id
    }
    return flows.at(0)?.id ?? readingOrder(pageId).at(0) ?? null
  }

  /** Every screen of the page, top to bottom and left to right. */
  function readingOrder(pageId: string): string[] {
    const ids = pageScreens(ctx.graph, pageId).map(({ id }) => id)
    const read = presentedFrames(ctx.graph, pageId, ids)
    return [...read, ...ids.filter((id) => !read.includes(id))]
  }

  /**
   * Plays the page's prototype from a screen, or from where Present starts it. The arrow keys move
   * through the screens its flow reaches, or through the page's when nothing is linked. False when
   * the page has no screen to play.
   */
  function presentPrototype(startId: string | null = null): boolean {
    const pageId = ctx.state.currentPageId
    const start = startId ?? startingScreen()
    const node = start === null ? undefined : ctx.graph.getNode(start)
    if (!node || !isScreen(ctx.graph, node)) return false
    const linked = pageLinks(ctx.graph, pageId).length > 0
    const screenIds = linked ? [...reachableScreens(ctx.graph, node.id)] : readingOrder(pageId)
    halt()
    player = createPrototypePlayer(ctx.graph, node.id, {
      screens: screenIds,
      openLink: (url, _newTab, asked) => ctx.emitEditorEvent('prototype:link-followed', url, asked),
      visible: (screen) => shownArea(screen, fitted, playedView()),
      version: () => ctx.state.sceneVersion
    })
    player.restart(seconds())
    const view = ctx.state.prototype?.view
    ctx.state.prototype = {
      startId: node.id,
      screenIds,
      screenId: node.id,
      ...(view ? { view } : {})
    }
    schedule()
    return true
  }

  /** What the page's setting and the person watching have it play on, and how large. */
  function playedView(): PlayedView {
    const page = ctx.graph.getNode(ctx.state.currentPageId)
    const { hideDevice, sizing: chosen } = ctx.state.prototype?.view ?? {}
    const usual: PrototypeSizing = page?.prototypeDevice?.type === 'PRESENTATION' ? 'FILL' : 'FIT'
    const sizing = chosen ?? usual
    const device = hideDevice ? null : playedDevice(page?.prototypeDevice)
    // A device is fitted whole, never by its width alone.
    return { device, sizing: device && sizing === 'FIT_WIDTH' ? 'FIT' : sizing, pan }
  }

  /** What the prototype shows at this moment; nothing when none plays. */
  function prototypeScene(): PrototypeScene {
    if (!player) return { surfaces: [] }
    const background = ctx.graph.getNode(ctx.state.currentPageId)?.prototypeBackground
    return { ...player.sceneAt(seconds()), view: playedView(), background }
  }

  /** How large the prototype plays now, and whether it plays on a device or could. */
  function prototypeViewed(): { sizing: PrototypeSizing; device: 'none' | 'hidden' | 'shown' } {
    const page = ctx.graph.getNode(ctx.state.currentPageId)
    const { device, sizing } = playedView()
    if (device) return { sizing, device: 'shown' }
    return { sizing, device: playedDevice(page?.prototypeDevice) ? 'hidden' : 'none' }
  }

  /** Changes how the prototype shows while it plays; the document stays as it is. */
  function setPrototypeView(change: PrototypeViewSettings): void {
    const status = ctx.state.prototype
    if (!status) return
    pan = CENTERED
    ctx.state.prototype = { ...status, view: { ...status.view, ...change } }
    ctx.requestRepaint()
  }

  /** Where the corner of the screen on show is in the window, and its scale; null with none. */
  function prototypePlacement(): SlidePlacement | null {
    const screen: SceneNode | undefined = player ? ctx.graph.getNode(player.screenId) : undefined
    if (!screen || !fitted) return null
    const view = playedView()
    const { origin = CENTERED, ...stage } = shownArea(screen, fitted, view)
    const { x, y, scale } = placePlayed(stage, fitted, view)
    return { x: x - origin.x * scale, y: y - origin.y * scale, scale }
  }

  /** Moves a device larger than the window in it, by CSS pixels; false when it cannot go on. */
  function panPrototype(by: Vector): boolean {
    if (!player || !fitted) return false
    const range = panRange(fitted, playedView())
    const next = {
      x: clamp(pan.x + by.x, -range.x, range.x),
      y: clamp(pan.y + by.y, -range.y, range.y)
    }
    if (next.x === pan.x && next.y === pan.y) return false
    pan = next
    ctx.requestRepaint()
    return true
  }

  /** Fits the prototype to the window it plays in. */
  function fitPrototype(size: Size): void {
    fitted = size
    ctx.requestRepaint()
  }

  /** Passes something the person did to the player, and draws what came of it. */
  function act<T>(run: (player: PrototypePlayer, now: number) => T, otherwise: T): T {
    if (!player) return otherwise
    const result = run(player, seconds())
    if (result !== false) schedule()
    return result
  }

  /** The pointer moved, pressed, or let go at a point of the screen on show. */
  function prototypePointerMove(at: Vector): boolean {
    return act((current, now) => current.pointerMove(at, now), false)
  }
  function prototypePointerDown(at: Vector): boolean {
    return act((current, now) => current.pointerDown(at, now), false)
  }
  function prototypePointerUp(at: Vector): ClickResult {
    return act<ClickResult>((current, now) => current.pointerUp(at, now), 'played')
  }
  function prototypePointerLeave(): boolean {
    return act((current, now) => current.pointerLeave(now), false)
  }

  /** Scrolls what is under a point of the screen on show. */
  function scrollPrototype(at: Vector, by: Vector): boolean {
    return act((current) => current.scrollAt(at, by), false)
  }

  /** Runs the interaction those keys start, if one does. */
  function prototypeKey(keyCodes: readonly number[]): boolean {
    return act((current, now) => current.key(keyCodes, now), false)
  }

  /** Whether a click at a point of the screen on show does something. */
  function prototypeClickable(at: Vector): boolean {
    return player?.clickable(at) ?? false
  }

  /** The areas of the screen on show that something can be done to. */
  function prototypeHotspots(): PrototypeHotspot[] {
    return player?.hotspots() ?? []
  }

  function stepPrototype(by: 1 | -1): boolean {
    return act((current, now) => current.step(by, now), false)
  }

  /** Starts over, from another screen when one is given. */
  function restartPrototype(startId?: string): void {
    if (startId !== undefined && startId !== ctx.state.prototype?.startId) {
      presentPrototype(startId)
      return
    }
    act((current, now) => current.restart(now), undefined)
  }

  function stopPrototype(): void {
    halt()
    player = null
    pan = CENTERED
    if (ctx.state.prototype) ctx.state.prototype = null
  }

  ctx.onEditorEvent('graph:replaced', stopPrototype)

  return {
    presentPrototype,
    prototypeScene,
    fitPrototype,
    prototypeViewed,
    setPrototypeView,
    prototypePlacement,
    panPrototype,
    prototypePointerMove,
    prototypePointerDown,
    prototypePointerUp,
    prototypePointerLeave,
    scrollPrototype,
    prototypeKey,
    prototypeClickable,
    prototypeHotspots,
    stepPrototype,
    restartPrototype,
    stopPrototype
  }
}
