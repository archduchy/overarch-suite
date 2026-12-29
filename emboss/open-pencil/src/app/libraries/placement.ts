import { insertionPlace, type InsertionPlace } from '@open-pencil/core'

import type { EditorStore } from '@/app/editor/session'

/**
 * Where an inserted instance of `componentId` goes, by the rule every insert command follows
 * (`insertionPlace`); it and the `nested` components it brings along are never put inside
 * themselves.
 */
export function instancePlacement(
  editor: EditorStore,
  componentId: string,
  nested: readonly string[] = []
): InsertionPlace {
  const component = editor.graph.getNode(componentId)
  const center = editor.viewportCanvasCenter()
  return insertionPlace(
    editor,
    { width: component?.width ?? 0, height: component?.height ?? 0 },
    editor.screenToCanvas(center.x, center.y),
    [componentId, ...nested]
  )
}
