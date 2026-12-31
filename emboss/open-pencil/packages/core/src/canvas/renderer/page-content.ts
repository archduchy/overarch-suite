import type { Canvas } from '@open-pencil/canvaskit'
import type { SceneGraph } from '@open-pencil/scene-graph'

import { renderTopLayers } from '#core/canvas/clip/row'
import { drawOutlinePage } from '#core/canvas/outline-view'
import { drawPixelPreview } from '#core/canvas/pixel-preview'
import type { EditorState } from '#core/editor/types'

import type { RenderOverlays, SkiaRenderer } from './skia'
import { renderPageWithPreviews } from './transient-previews'

/** The outline view and pixel preview an editing canvas asks for; a preview shows neither. */
export function viewModeOverlays(
  editChrome: boolean,
  state: EditorState
): Pick<RenderOverlays, 'outlineView' | 'pixelPreview'> {
  if (!editChrome) return {}
  return {
    outlineView: state.outlineView
      ? {
          showHidden: state.outlineShowHidden === true,
          showBounds: state.outlineShowBounds === true
        }
      : undefined,
    pixelPreview: state.pixelPreview || undefined
  }
}

/** Draws the current page as the canvas shows it: its layers, their outlines, or its pixels. */
export function renderPageChildren(
  r: SkiaRenderer,
  canvas: Canvas,
  graph: SceneGraph,
  overlays: RenderOverlays
): void {
  if (overlays.outlineView) {
    drawOutlinePage(r, canvas, graph, overlays.outlineView, overlays)
    return
  }
  if (overlays.pixelPreview) {
    drawPixelPreview(r, canvas, overlays.pixelPreview, (target) =>
      renderPageLayers(r, target, graph, overlays)
    )
    return
  }
  renderPageLayers(r, canvas, graph, overlays)
}

function renderPageLayers(
  r: SkiaRenderer,
  canvas: Canvas,
  graph: SceneGraph,
  overlays: RenderOverlays
): void {
  if (renderPageWithPreviews(r, canvas, graph, overlays)) return
  const pageNode = graph.getNode(r.pageId ?? graph.rootId)
  if (!pageNode) return
  renderTopLayers(r, canvas, graph, pageNode.childIds, overlays)
}
