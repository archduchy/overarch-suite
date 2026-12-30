import { TILE, txOf, tyOf, type Mask } from '@open-pencil/pixels'
import type { SceneGraph } from '@open-pencil/scene-graph'

import { openPictureOf } from '#core/pixels/open-sessions'

/**
 * The selections Claude made, for pictures not open in the editor; an open one's selection is the
 * editor's own. `byPicture` keeps a selection that moved with its pixels beside each state, so
 * undo finds it where the pixels are.
 */
interface Kept {
  current: Mask | null
  byPicture: Map<string, Mask | null>
}

const kept = new WeakMap<SceneGraph, Map<string, Kept>>()

export interface PictureSize {
  width: number
  height: number
}

export function selectionOf(
  graph: SceneGraph,
  id: string,
  hash: string,
  { width, height }: PictureSize
): Mask | null {
  const open = openPictureOf(graph)
  if (open?.nodeId === id) return open.session.selection
  const entry = kept.get(graph)?.get(id)
  if (!entry) return null
  const mask = entry.byPicture.has(hash) ? (entry.byPicture.get(hash) ?? null) : entry.current
  return mask?.width === width && mask.height === height ? mask : null
}

export function select(graph: SceneGraph, id: string, mask: Mask | null): void {
  const open = openPictureOf(graph)
  if (open?.nodeId === id) {
    open.session.setSelection(mask, mask ? 'Select pixels' : 'Deselect')
    return
  }
  const selections = kept.get(graph) ?? new Map<string, Kept>()
  kept.set(graph, selections)
  selections.set(id, { current: mask, byPicture: new Map() })
}

/**
 * Has the selection go with pixels that moved from picture `from` to `to`. The editor's own
 * selection stays: moving it would be a second undo step.
 */
export function moveSelection(
  graph: SceneGraph,
  id: string,
  { from, to }: { from: string; to: string },
  before: Mask,
  after: Mask
): boolean {
  const entry = kept.get(graph)?.get(id)
  if (openPictureOf(graph)?.nodeId === id || !entry) return false
  entry.byPicture.set(from, before).set(to, after)
  entry.current = after
  return true
}

/** How many pixels a selection holds, however weakly, and the box around them. */
export function describeSelection(mask: Mask | null, { width, height }: PictureSize) {
  if (!mask) return { selection: 'none' as const, selected_pixels: width * height }
  let count = 0
  for (const [key, tile] of mask.tiles) {
    const across = Math.min(TILE, width - txOf(key) * TILE)
    const down = Math.min(TILE, height - tyOf(key) * TILE)
    for (let y = 0; y < down; y++) {
      for (let x = 0; x < across; x++) if (tile[y * TILE + x] > 0) count++
    }
  }
  const box = mask.bounds()
  const bounds = box && {
    x: box.x0,
    y: box.y0,
    width: box.x1 - box.x0,
    height: box.y1 - box.y0
  }
  return { selection: 'pixels' as const, selected_pixels: count, bounds }
}
