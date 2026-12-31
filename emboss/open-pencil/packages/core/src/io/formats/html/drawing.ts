import type { SceneGraph, SceneNode } from '@open-pencil/scene-graph'
import { childClipGroups, clipGroupsAmong, type ClipGroup } from '@open-pencil/scene-graph/masks'

import { withBooleanOutlines } from '#core/io/formats/svg/boolean/combine'
import { withCanvasTextLayout } from '#core/io/formats/svg/text/layout'
import type { SVGTextLayout } from '#core/io/formats/svg/text/lines'
import { prepareGraphFonts } from '#core/text/prepare'

import type { VectorDrawing } from './vectors'

/** Whether text is clipped to a layer, which the page then draws as SVG. */
function clipsText(graph: SceneGraph, nodeIds: readonly string[]): boolean {
  const holds = (node: SceneNode): boolean =>
    node.visible && (node.type === 'TEXT' || graph.getChildren(node.id).some(holds))
  const inGroups = (groups: ClipGroup[]): boolean =>
    groups.some(
      ({ base, over }) =>
        (over.length > 0 && [base, ...over].some(holds)) || inGroups(childClipGroups(graph, base))
    )
  return inGroups(clipGroupsAmong(graph, nodeIds))
}

/**
 * Runs `render` with what the canvas knows of the drawings under `nodeIds`, starting a renderer
 * only when boolean operations or text clipped to a layer need one.
 */
export async function withVectorDrawing<T>(
  graph: SceneGraph,
  nodeIds: string[],
  render: (drawing: VectorDrawing) => Promise<T>
): Promise<T> {
  const draw = (textLayout?: SVGTextLayout) =>
    withBooleanOutlines(graph, nodeIds, async (booleanOutlines) =>
      render({ booleanOutlines, textLayout })
    )
  if (!clipsText(graph, nodeIds)) return draw()
  await prepareGraphFonts(graph, nodeIds)
  return withCanvasTextLayout(draw)
}
