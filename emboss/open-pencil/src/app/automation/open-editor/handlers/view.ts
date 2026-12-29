import { resolveEditorProfile } from '@open-pencil/core'

import type { EditorStore } from '@/app/editor/active-store'

import type { AppToolHandler } from './types'

const PIXEL_PREVIEWS = ['off', '1x', '2x'] as const

function readView({ state }: EditorStore) {
  return {
    layout_guides: state.showGuides !== false,
    outlines: state.outlineView === true,
    outline_hidden_layers: state.outlineShowHidden === true,
    outline_bounds: state.outlineShowBounds === true,
    pixel_preview: PIXEL_PREVIEWS[state.pixelPreview ?? 0],
    annotations: state.showAnnotations !== false,
    pixel_grid: state.showPixelGrid !== false,
    size_labels: state.showSizeLabels !== false,
    inspect: resolveEditorProfile(state).inspecting,
    panels: state.showUI
  }
}

export const setView: AppToolHandler<'set_view'> = ({ store }, args) => {
  const { state } = store
  if (args.layout_guides !== undefined) {
    state.showGuides = args.layout_guides
    if (!args.layout_guides) store.setSelectedGuide(null)
  }
  if (args.outlines !== undefined) state.outlineView = args.outlines
  if (args.outline_hidden_layers !== undefined) state.outlineShowHidden = args.outline_hidden_layers
  if (args.outline_bounds !== undefined) state.outlineShowBounds = args.outline_bounds
  if (args.pixel_preview !== undefined) {
    const at = PIXEL_PREVIEWS.indexOf(args.pixel_preview)
    state.pixelPreview = at === 1 || at === 2 ? at : 0
  }
  if (args.annotations !== undefined) {
    state.showAnnotations = args.annotations
    if (!args.annotations) store.openAnnotation(null)
  }
  if (args.pixel_grid !== undefined) state.showPixelGrid = args.pixel_grid
  if (args.size_labels !== undefined) state.showSizeLabels = args.size_labels
  if (args.panels !== undefined) state.showUI = args.panels
  if (args.inspect !== undefined && args.inspect !== resolveEditorProfile(state).inspecting) {
    store.toggleInspect()
  }
  store.requestRepaint()
  return readView(store)
}
