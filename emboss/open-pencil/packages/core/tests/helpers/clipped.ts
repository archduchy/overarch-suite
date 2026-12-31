import type { SceneGraph, SceneNode } from '@open-pencil/scene-graph'
import { withClipToBelow } from '@open-pencil/scene-graph/pictures'

/** Fields of a layer clipped to the one below it. */
export const clippedFields = (fields: Partial<SceneNode> = {}): Partial<SceneNode> => ({
  ...fields,
  pluginData: withClipToBelow({ pluginData: fields.pluginData ?? [] }, true)
})

export const clipFill = (r: number, g: number, b: number, a = 1): SceneNode['fills'][number] => ({
  type: 'SOLID',
  color: { r, g, b, a },
  opacity: 1,
  visible: true
})

/**
 * A 200 × 120 white frame at `at` with a blue 80 × 60 base at 40, 30, a red layer clipped to it
 * that reaches 60 past it on every side but its left half, and a green square beside them.
 */
export function clippedScene(
  graph: SceneGraph,
  base: Partial<SceneNode> = {},
  at = { x: 0, y: 0 }
) {
  const frame = graph.createNode('FRAME', graph.getPages()[0].id, {
    name: 'Card',
    ...at,
    width: 200,
    height: 120,
    fills: [clipFill(1, 1, 1)]
  })
  const below = graph.createNode('RECTANGLE', frame.id, {
    name: 'Base',
    x: 40,
    y: 30,
    width: 80,
    height: 60,
    fills: [clipFill(0, 0, 1)],
    ...base
  })
  const clipped = graph.createNode(
    'RECTANGLE',
    frame.id,
    clippedFields({
      name: 'Clipped',
      x: 80,
      y: -30,
      width: 100,
      height: 180,
      fills: [clipFill(1, 0, 0)]
    })
  )
  const beside = graph.createNode('RECTANGLE', frame.id, {
    name: 'Beside',
    x: 160,
    y: 90,
    width: 20,
    height: 20,
    fills: [clipFill(0, 1, 0)]
  })
  return { frame, below, clipped, beside }
}
