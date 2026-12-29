import type { SceneNode } from '@open-pencil/scene-graph'

import type { SkiaRenderer } from '#core/canvas/renderer/skia'
import { LAYER_HIT_PAD, LAYER_LIST_LIMIT } from '#core/constants'
import type { EditorContext } from '#core/editor/types'
import { canvasRootId, resolveEditorProfile, stagedSlide } from '#core/editor/views'
import { motionAtPlayhead } from '#core/geometry/motion'

import { drawnPoints } from './drawn-hit'
import { selectedLayerHoldingPress } from './held-press'

export function createSelectionHitTestActions(
  ctx: EditorContext,
  select: (ids: string[], additive?: boolean) => void,
  clearSelection: () => void,
  enterContainerOf: (nodeId: string) => void
) {
  /**
   * The layer a click selects, found from the page: the selection and the entered container open
   * their ancestors, so an entered container never limits where a click lands, as in Figma.
   */
  function hitTestAtPoint(cx: number, cy: number, deep = false): SceneNode | null {
    return hitAt(cx, cy, deep, false)
  }

  /** Where a canvas point is tested: the page or slide on show, as it is drawn. */
  function hitSpace() {
    const playhead = ctx.state.motionPlayhead
    return {
      pad: LAYER_HIT_PAD / ctx.state.zoom,
      scope: canvasRootId(ctx.graph, ctx.state),
      drawn: playhead
        ? drawnPoints(
            ctx.graph,
            motionAtPlayhead(ctx.graph, { ...playhead, sceneVersion: ctx.state.sceneVersion })
          )
        : undefined
    }
  }

  /**
   * As `hitTestAtPoint`, with locked layers hit (`locked`), as a right-click hits them. While a
   * Motion timeline is open, layers are hit where it draws them.
   */
  function hitAt(cx: number, cy: number, deep: boolean, locked: boolean): SceneNode | null {
    const renderer = ctx.getRenderer()
    if (!renderer) return null
    const { pad, scope, drawn } = hitSpace()
    if (ctx.state.enteredContainerId && !ctx.graph.getNode(ctx.state.enteredContainerId)) {
      ctx.state.enteredContainerId = null
    }
    return deep
      ? ctx.graph.hitTestDeep(cx, cy, scope, pad, drawn)
      : ctx.graph.hitTestSelectable(cx, cy, scope, ctx.state.selectedIds, {
          pad,
          framesOpen: resolveEditorProfile(ctx.state).framesOpen,
          enteredId: ctx.state.enteredContainerId,
          locked,
          drawn
        })
  }

  /**
   * A name drawn on a pane's overlay canvas, in draw order: a component's label, then a section
   * title, then a frame title. A right-click hits a locked layer's name as it hits its body.
   */
  function labelAt(renderer: SkiaRenderer, cx: number, cy: number): SceneNode | null {
    // A slide on the stage hides every name around it, as the canvas draws none there.
    if (stagedSlide(ctx.graph, ctx.state)) return null
    const preview = ctx.state.rotationPreview
    const graph = ctx.graph
    const filter = { locked: true }
    if (typeof renderer.hitTestComponentLabel === 'function') {
      const component = renderer.hitTestComponentLabel(graph, cx, cy, preview, filter)
      if (component) return component
    }
    if (typeof renderer.hitTestSectionTitle === 'function') {
      const section = renderer.hitTestSectionTitle(graph, cx, cy, preview, filter)
      if (section) return section
    }
    return typeof renderer.hitTestFrameTitle === 'function'
      ? renderer.hitTestFrameTitle(graph, cx, cy, preview, filter)
      : null
  }

  /**
   * Selects what a right-click is over, as Figma does: the layer a click would select, a locked
   * one included, or else the frame or section whose empty area is under the point, which a click
   * leaves for a marquee. A name above a frame, section, or component is part of that layer, read
   * from `renderer` (the pane's overlay canvas; the editor's current canvas when omitted). The
   * entered container follows the selection, as it does after a press. Returns the layer it hit.
   * A right-click inside the selection keeps it, as a press there does. `keepSelectionOnMiss`
   * leaves the selection alone when nothing is hit, as the Comment tool's right-click does in
   * Figma.
   */
  function selectAtPoint(
    cx: number,
    cy: number,
    renderer?: SkiaRenderer | null,
    { keepSelectionOnMiss = false }: { keepSelectionOnMiss?: boolean } = {}
  ): SceneNode | null {
    // Each pane hit-tests names with its own page, zoom, viewport, and label cache.
    const labels = renderer === undefined ? ctx.getRenderer() : renderer
    const hit =
      (labels ? labelAt(labels, cx, cy) : null) ??
      hitAt(cx, cy, false, true) ??
      ctx.graph.hitTestOpenContainer(cx, cy, canvasRootId(ctx.graph, ctx.state))
    const { selectedIds } = ctx.state
    if (hit) {
      if (
        !selectedIds.has(hit.id) &&
        !selectedLayerHoldingPress(ctx.graph, selectedIds, hit, cx, cy)
      ) {
        select([hit.id])
        enterContainerOf(hit.id)
      }
    } else if (!keepSelectionOnMiss) {
      clearSelection()
    }
    return hit
  }

  /**
   * The layers under a right-click, for its menu to pick one from: the one whose name is there
   * (`renderer`, as for `selectAtPoint`), then every layer shown there, the top one first.
   */
  function layersAtPoint(cx: number, cy: number, renderer?: SkiaRenderer | null): SceneNode[] {
    const labels = renderer === undefined ? ctx.getRenderer() : renderer
    const named = labels ? labelAt(labels, cx, cy) : null
    const { pad, scope, drawn } = hitSpace()
    const layers = ctx.graph.layersAt(cx, cy, scope, { pad, drawn, limit: LAYER_LIST_LIMIT })
    if (!named) return layers
    return [named, ...layers.filter((layer) => layer !== named)].slice(0, LAYER_LIST_LIMIT)
  }

  return { hitTestAtPoint, selectAtPoint, layersAtPoint }
}
