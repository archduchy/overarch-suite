import {
  useDocumentVisibility,
  useEventListener,
  usePreferredReducedMotion,
  watchThrottled
} from '@vueuse/core'
import { computed, onScopeDispose, watch, type Ref } from 'vue'

import { liveFrames, resolveEditorProfile, type Editor, type EditorState } from '@open-pencil/core'
import type { SkiaRenderer } from '@open-pencil/core/canvas'
import { worldRectToScreen } from '@open-pencil/core/geometry'
import type { SceneNode } from '@open-pencil/scene-graph'
import type { Rect, Size, Vector } from '@open-pencil/scene-graph/primitives'

import {
  presentedLayersAt,
  presentedRoots,
  waitsForClick,
  type MediaRoot,
  type PresentedMedia
} from './page'
import { createMediaPlayer } from './player'

/** How often what is on screen is checked while the view moves. */
const VIEW_CHECK_MS = 200
/** How far, in screen pixels, a press may move and still be a click rather than a pan. */
const CLICK_SLOP = 4

/**
 * Plays the videos and animated GIFs a canvas shows while it previews its page, plays a frame in
 * place, or presents a deck or prototype; while editing, and for someone who asked their system for less
 * motion, each stands at its still frame. In preview a click plays and pauses a video that does
 * not start by itself; a prototype, whose clicks run its interactions, passes the ones it has no
 * use for to `toggleVideoAt`.
 */
export function useMediaPlayback(options: {
  canvas: Ref<HTMLCanvasElement | null>
  editor: Editor
  getRenderer: () => SkiaRenderer | null
  /** The view this canvas draws: its pan, zoom, page, and whether it previews. */
  getView: () => EditorState
  getViewport: () => Size
  /** Whether the canvas is on the page's screen; a canvas scrolled off the page plays nothing. */
  onPage: () => boolean
  markDirty: () => void
}) {
  const { canvas, editor, getRenderer, getView, getViewport, onPage, markDirty } = options
  const motion = usePreferredReducedMotion()
  const documentVisibility = useDocumentVisibility()

  /** What a presenting canvas shows now, or null for a canvas that shows its page. */
  function presented(): PresentedMedia | null {
    return resolveEditorProfile(getView()).presentation?.() ?? null
  }

  /** What plays: what is presented, the whole page in preview, or the frames played in place. */
  function playingRoots(): readonly MediaRoot[] {
    const scene = presented()
    if (scene) {
      // A presentation moves on by itself, and asks only for a repaint when it does.
      void editor.state.renderVersion
      return presentedRoots(scene)
    }
    const view = getView()
    return (liveFrames(editor.graph, view).inPlace ?? [view.currentPageId]).map((id) => ({ id }))
  }
  /** The same list until what plays changes, however often the canvas is drawn in between. */
  const roots = computed<readonly MediaRoot[]>((before) => {
    const now = playingRoots()
    const same =
      before?.length === now.length &&
      now.every(({ id, graph }, index) => before[index].id === id && before[index].graph === graph)
    return same ? before : now
  })

  function isShown(bounds: readonly Rect[]): boolean {
    if (!onPage() || documentVisibility.value === 'hidden') return false
    // A presentation places its slide itself, whatever the view's pan and zoom.
    if (resolveEditorProfile(getView()).presentation) return true
    const view = getView()
    const { width, height } = getViewport()
    return bounds.some((bound) => {
      const rect = worldRectToScreen(view, bound)
      return (
        rect.x < width && rect.x + rect.width > 0 && rect.y < height && rect.y + rect.height > 0
      )
    })
  }

  const player = createMediaPlayer({
    graph: () => editor.graph,
    getRenderer,
    markDirty,
    isShown,
    autoplays: () => motion.value !== 'reduce'
  })

  function sync() {
    if (roots.value.length > 0) player.play(roots.value)
    else player.stop()
  }

  watch([roots, () => editor.state.sceneVersion, documentVisibility, onPage], sync, {
    immediate: true
  })
  // Turning reduced motion on or off starts what plays over by the new setting.
  watch(motion, () => {
    player.stop()
    sync()
  })
  watchThrottled(
    () => [
      getView().panX,
      getView().panY,
      getView().zoom,
      getViewport().width,
      getViewport().height
    ],
    sync,
    { throttle: VIEW_CHECK_MS }
  )

  // Another canvas, with the editor's overlays, may lie over this one and take its clicks.
  const area = () => canvas.value?.parentElement
  let pressed = { x: 0, y: 0 }
  useEventListener(area, 'pointerdown', (event: PointerEvent) => {
    pressed = { x: event.clientX, y: event.clientY }
  })
  useEventListener(area, 'click', (event: MouseEvent) => {
    // A live control over the canvas keeps its clicks.
    if (!(event.target instanceof HTMLCanvasElement)) return
    // A slide's click moves the deck on, and one on the edited canvas selects.
    if (!canvas.value || !resolveEditorProfile(getView()).live) return
    if (Math.hypot(event.clientX - pressed.x, event.clientY - pressed.y) > CLICK_SLOP) return
    const { panX, panY, zoom, currentPageId } = getView()
    const box = canvas.value.getBoundingClientRect()
    const x = (event.clientX - box.left - panX) / zoom
    const y = (event.clientY - box.top - panY) / zoom
    let node = editor.graph.hitTestDeep(x, y, currentPageId) ?? undefined
    while (node && !clickPlays(node)) node = editor.graph.getNode(node.parentId ?? '')
  })

  /** Plays or pauses the layer's video when it waits for a click; returns whether it did. */
  function clickPlays(node: SceneNode): boolean {
    return waitsForClick(node, motion.value === 'reduce') && player.toggle(node.id)
  }

  /**
   * Plays or pauses the topmost video under a point of a prototype's screen that does not start by
   * itself, and returns whether there was one. The prototype calls it for a click that runs none
   * of its interactions.
   */
  function toggleVideoAt(point: Vector): boolean {
    const scene = presented()
    if (!scene || !('surfaces' in scene)) return false
    const still = motion.value === 'reduce'
    return presentedLayersAt(scene.surfaces, point, (node) => waitsForClick(node, still)).some(
      ({ id }) => player.toggle(id)
    )
  }

  onScopeDispose(player.stop)

  return { toggleVideoAt }
}
