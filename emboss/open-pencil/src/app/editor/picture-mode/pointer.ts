import { useEventListener } from '@vueuse/core'
import { onScopeDispose, shallowReactive, type Ref } from 'vue'

import { screenToWorld, type ViewportTransform } from '@open-pencil/core/geometry'
import { invertMatrix, type AffineMatrix, type PenPoint } from '@open-pencil/pixels'
import type { Vector } from '@open-pencil/scene-graph/primitives'
import {
  mapPoint,
  pictureToScreen,
  pixelScale,
  pointerTrail,
  usePictureNavigation,
  type ViewGesture
} from '@open-pencil/vue/canvas/picture'

import type { EditorStore } from '@/app/editor/active-store'
import { appPreferences } from '@/app/settings/preferences/store'

import { startGesture, type Gesture, type Keys } from './gesture'
import { followEdge } from './gesture/edge'
import { reportFailure } from './run'
import { cleanSize, largestTip, pictureSettings, tipOf } from './settings'
import { isDrawing, type PictureMode } from './state'
import { isPaintingTool } from './tools'

/** A second finger this soon after the first, before the first went far, means a pinch. */
const PINCH_MS = 250
const PINCH_TRAVEL = 12
/** How many CSS pixels of dragging take a brush from soft to hard. */
const HARDNESS_TRAVEL = 200
const ZOOM_CLICK = 2

/** What the pointer is doing, for what is drawn around it. */
export interface PointerView {
  /** Where the pointer is over the canvas, in CSS pixels; null while it is elsewhere. */
  at: Vector | null
  touch: boolean
  shift: boolean
  alt: boolean
  /** Space is held, which moves the view. */
  space: boolean
  gesture: Gesture | null
  panning: boolean
  /** While a drag sets the brush, its tip stays where the drag began. */
  tipAt: Vector | null
}

interface Running {
  id: number
  touch: boolean
  since: number
  from: Vector
  move: (event: PointerEvent) => void
  end: () => void
  cancel: () => void
}

const keysOf = ({ shiftKey, altKey }: MouseEvent | KeyboardEvent): Keys => ({
  shift: shiftKey,
  alt: altKey
})

/**
 * The pointer over the open picture. One pointer draws at a time; while it does nothing else
 * starts, and whatever takes the pointer away ends what it drew as it is.
 */
export function usePicturePointer(
  canvas: Readonly<Ref<HTMLCanvasElement | null>>,
  store: EditorStore,
  mode: PictureMode,
  view: () => ViewportTransform
): { pointer: PointerView; stop: () => void } {
  const pointer = shallowReactive<PointerView>({
    at: null,
    touch: false,
    shift: false,
    alt: false,
    space: false,
    gesture: null,
    panning: false,
    tipAt: null
  })
  const navigation = usePictureNavigation(
    canvas,
    store,
    () => appPreferences.value.navigation.zoomSpeed
  )
  let running: Running | null = null
  const fingers = new Map<number, Vector>()
  let pinch: ViewGesture | null = null
  let penSeen = false
  let hovering = 0

  function place(event: Pick<MouseEvent, 'clientX' | 'clientY'>): Vector {
    const rect = canvas.value?.getBoundingClientRect()
    return { x: event.clientX - (rect?.left ?? 0), y: event.clientY - (rect?.top ?? 0) }
  }

  /**
   * Turns points of the screen into pixels of the picture for one gesture. A tiled picture starts
   * in the tile that was pressed and goes on past its edge instead of jumping to the other side.
   */
  function pixelsFrom(at: Vector) {
    const { session } = mode
    const matrix = session && pictureToScreen(session, view())
    const back = matrix && invertMatrix(matrix)
    if (!session || !matrix || !back) return null
    const straight = mapPoint(back, at)
    const wrapped = session.toPixel(screenToWorld(view(), at))
    const { width, height } = session
    const shift = {
      x: Math.round((wrapped.x - straight.x) / width) * width,
      y: Math.round((wrapped.y - straight.y) / height) * height
    }
    const toPixel = (point: Vector): Vector => {
      const { x, y } = mapPoint(back, point)
      return { x: x + shift.x, y: y + shift.y }
    }
    const [a, b, c, d] = matrix
    const origin = mapPoint(matrix, { x: -shift.x, y: -shift.y })
    const placed: AffineMatrix = [a, b, c, d, origin.x, origin.y]
    return { matrix: placed, toPixel }
  }

  function begin(event: PointerEvent, gesture: Omit<Running, 'id' | 'touch' | 'since' | 'from'>) {
    running = {
      ...gesture,
      id: event.pointerId,
      touch: event.pointerType === 'touch',
      since: event.timeStamp,
      from: place(event)
    }
    mode.abandon = () => finish('cancel')
    // One made by a script cannot be held; its events still arrive here.
    if (!hold(event)) console.warn('The canvas could not hold on to the pointer')
  }

  /** Has every event of the pointer arrive here, wherever it goes; false when it is gone. */
  function hold({ pointerId }: PointerEvent): boolean {
    try {
      canvas.value?.setPointerCapture(pointerId)
      return true
    } catch {
      return false
    }
  }

  function finish(how: 'end' | 'cancel') {
    const was = running
    if (!was) return
    running = null
    mode.abandon = null
    pointer.gesture = null
    pointer.panning = false
    pointer.tipAt = null
    if (canvas.value?.hasPointerCapture(was.id)) canvas.value.releasePointerCapture(was.id)
    try {
      was[how]()
    } catch (error) {
      reportFailure(error)
    }
  }

  function startPan(event: PointerEvent) {
    const pan = navigation.startPan(place(event))
    pointer.panning = true
    begin(event, { move: (moved) => pan.move(place(moved)), end: pan.end, cancel: pan.end })
  }

  /** Alt and the right button: sideways sets the brush's size, up and down its hardness. */
  function startBrushDrag(event: PointerEvent): boolean {
    const { tool } = mode
    const tip = tipOf(tool)
    if (!tip || !mode.session) return false
    const { size } = tip
    const edge = isPaintingTool(tool) && tool !== 'pencil' ? pictureSettings[tool] : null
    const hardness = edge?.hardness ?? 1
    const from = place(event)
    const scale = pixelScale(pictureToScreen(mode.session, view()))
    pointer.tipAt = from
    begin(event, {
      move(moved) {
        const at = place(moved)
        // The edge of the tip follows the pointer, whichever zoom the picture is shown at.
        tip.size = cleanSize(size + ((at.x - from.x) * 2) / scale, largestTip(tool))
        if (!edge) return
        const next = hardness - (at.y - from.y) / HARDNESS_TRAVEL
        edge.hardness = Math.round(Math.min(1, Math.max(0, next)) * 100) / 100
      },
      end: () => undefined,
      cancel() {
        tip.size = size
        if (edge) edge.hardness = hardness
      }
    })
    return true
  }

  function startTool(event: PointerEvent) {
    const at = place(event)
    const pixels = pixelsFrom(at)
    if (!pixels) return
    const { matrix, toPixel } = pixels
    const trail = (moved: PointerEvent): PenPoint[] =>
      pointerTrail(moved, (client) => toPixel(place({ clientX: client.x, clientY: client.y })))
    // The press itself, without points the browser gathered before it.
    const point = { ...toPixel(at), pressure: trail(event).at(-1)?.pressure ?? 1 }
    const gesture = startGesture({
      mode,
      point,
      keys: keysOf(event),
      scale: pixelScale(matrix),
      matrix,
      at
    })
    if (!gesture) return
    pointer.gesture = gesture
    let { pressure } = point
    begin(event, {
      move(moved) {
        let points = trail(moved)
        // A pen that is lifted reports no pressure where it left, which would thin out the end.
        if (moved.type === 'pointerup') points = points.map((last) => ({ ...last, pressure }))
        pressure = points.at(-1)?.pressure ?? pressure
        gesture.move(points, keysOf(moved))
      },
      end: gesture.end,
      cancel: gesture.cancel
    })
  }

  /** Lays the open line along the edge up to the pointer, once a frame at the most. */
  function hover() {
    hovering = 0
    const pixels = !running && pointer.at && pixelsFrom(pointer.at)
    if (pixels && pointer.at) followEdge(mode, pixels.toPixel(pointer.at))
  }

  function clickZoom(event: PointerEvent) {
    const { x, y } = place(event)
    const factor = event.altKey ? 1 / ZOOM_CLICK : ZOOM_CLICK
    store.setZoomAroundPoint(store.state.zoom * factor, x, y)
  }

  const middleOfFingers = () => {
    const [a, b] = [...fingers.values()]
    return {
      at: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 },
      spread: Math.hypot(a.x - b.x, a.y - b.y)
    }
  }

  /** Whether a finger is taken for moving the view, or for nothing. */
  function takesFinger(event: PointerEvent): boolean {
    if (event.pointerType !== 'touch') return false
    fingers.set(event.pointerId, place(event))
    if (fingers.size === 1) return false
    const first = running
    if (fingers.size > 2 || pinch) return true
    if (first) {
      const at = fingers.get(first.id)
      const travelled = at ? Math.hypot(at.x - first.from.x, at.y - first.from.y) : Infinity
      const soon = event.timeStamp - first.since < PINCH_MS && travelled <= PINCH_TRAVEL
      if (!first.touch || !(soon || pointer.panning)) return true
      finish('cancel')
    }
    const { at, spread } = middleOfFingers()
    pinch = navigation.startPinch(at, spread)
    return true
  }

  useEventListener(canvas, 'pointerdown', (event) => {
    if (takesFinger(event) || running || !mode.session) return
    canvas.value?.focus({ preventScroll: true })
    pointer.at = place(event)
    pointer.touch = event.pointerType === 'touch'
    if (event.pointerType === 'pen') penSeen = true
    const { tool } = mode
    // Someone who draws with a pen rests the hand and moves the view with a finger.
    const moves = tool === 'hand' || pointer.space || (pointer.touch && penSeen)
    if (event.button === 1 || (event.button === 0 && moves)) {
      event.preventDefault()
      startPan(event)
    } else if (event.button === 2 && event.altKey) startBrushDrag(event)
    else if (event.button === 0 && tool === 'zoom') clickZoom(event)
    else if (event.button === 0) startTool(event)
  })

  useEventListener(canvas, 'pointermove', (event) => {
    if (fingers.has(event.pointerId)) fingers.set(event.pointerId, place(event))
    if (pinch && fingers.size === 2) {
      const { at, spread } = middleOfFingers()
      pinch.move(at, spread)
      return
    }
    if (running && running.id !== event.pointerId) return
    pointer.at = place(event)
    pointer.touch = event.pointerType === 'touch'
    pointer.shift = event.shiftKey
    pointer.alt = event.altKey
    if (running) running.move(event)
    else if (mode.trace) hovering ||= requestAnimationFrame(hover)
  })

  function lift(event: PointerEvent) {
    fingers.delete(event.pointerId)
    if (pinch && fingers.size < 2) {
      pinch.end()
      pinch = null
    }
    if (running?.id !== event.pointerId) return
    const { x, y } = place(event)
    if (event.type === 'pointerup' && (x !== pointer.at?.x || y !== pointer.at.y)) {
      running.move(event)
    }
    finish('end')
    if (event.pointerType === 'touch') pointer.at = null
  }
  useEventListener(canvas, ['pointerup', 'pointercancel'], lift)
  useEventListener(canvas, 'lostpointercapture', (event) => {
    if (running?.id !== event.pointerId) return
    // The browser lets go of it at a right click too, while the first button is still down.
    if (event.buttons === 0 || !hold(event)) finish('end')
  })
  useEventListener(canvas, 'pointerleave', () => {
    if (!running) pointer.at = null
  })
  // Without capture a release elsewhere would be missed.
  useEventListener(window, ['pointerup', 'pointercancel'], (event: PointerEvent) => {
    if (running?.id === event.pointerId) lift(event)
  })

  /** Ends what is under way as it is, as when the window goes away under it. */
  function stop() {
    finish('end')
    fingers.clear()
    pinch?.end()
    pinch = null
    pointer.space = false
    pointer.shift = false
    pointer.alt = false
  }
  useEventListener(window, 'blur', stop)
  useEventListener(document, 'visibilitychange', () => {
    if (document.hidden) stop()
  })
  onScopeDispose(() => {
    stop()
    cancelAnimationFrame(hovering)
  })

  /** Space held moves the view with any tool, unless a button or field has the key. */
  function holdSpace(event: KeyboardEvent) {
    const free = event.target === document.body || event.target === canvas.value
    if (event.type === 'keyup') pointer.space = false
    else if (free && !isDrawing(mode)) {
      pointer.space = true
      event.preventDefault()
    }
  }

  useEventListener(
    window,
    ['keydown', 'keyup'],
    (event: KeyboardEvent) => {
      const keys = keysOf(event)
      const changed = keys.shift !== pointer.shift || keys.alt !== pointer.alt
      Object.assign(pointer, keys)
      if (changed && isDrawing(mode)) pointer.gesture?.keys?.(keys)
      if (event.code === 'Space') holdSpace(event)
      if (!isDrawing(mode) || event.type !== 'keydown') return
      // While the pointer draws, no key may start anything else; Escape takes the drawing back.
      event.preventDefault()
      event.stopImmediatePropagation()
      if (event.key === 'Escape') mode.abandon?.()
    },
    { capture: true }
  )

  return { pointer, stop }
}
