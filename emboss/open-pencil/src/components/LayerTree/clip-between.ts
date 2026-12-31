import type { SceneGraph } from '@open-pencil/scene-graph'
import { paintOrder } from '@open-pencil/scene-graph/layout'
import { stickyTopLevelRow, type LayerRow } from '@open-pencil/vue/primitives/LayerTree'

interface ListScroll {
  scrollTop: number
  rowHeight: number
}

/** How near the line between two rows counts as between them, as a share of a row's height. */
const REACH = 0.25

/**
 * The upper of the two layers whose rows meet `y` pixels below the top of the list: the one that
 * is clipped to the other. Null away from such a line, and between layers of different groups.
 */
export function layerAboveLine(
  graph: SceneGraph,
  rows: readonly LayerRow[],
  y: number,
  { scrollTop, rowHeight }: ListScroll
): string | null {
  const pinned = stickyTopLevelRow(rows, scrollTop, rowHeight)
  if (pinned && y < pinned.offset + rowHeight) return null
  const place = (y + scrollTop) / rowHeight
  const line = Math.round(place)
  const after = rows.at(line)
  if (line === 0 || !after || Math.abs(place - line) > REACH) return null
  const parentId = graph.getNode(after.node.id)?.parentId
  const parent = parentId ? graph.getNode(parentId) : undefined
  // Between the two may lie the rows inside the first of them.
  const before = rows.slice(0, line).findLast((row) => row.level <= after.level)
  if (!parent || !before || before.level !== after.level) return null
  const order = paintOrder(parent)
  const [first, second] = [order.indexOf(before.node.id), order.indexOf(after.node.id)]
  return first > second ? before.node.id : after.node.id
}
