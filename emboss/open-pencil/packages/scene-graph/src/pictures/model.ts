import { readStillPaints, stillPaintOf, withStillPaints } from '../paints/stills'
import { OPEN_PENCIL_PLUGIN_DATA } from '../plugin-data/fields'
import type { Fill, SceneNode } from '../types'

/** The hash of the picture `paint` showed before it was edited; null when it never was. */
export function pictureOriginalOf(node: Pick<SceneNode, 'pluginData'>, paint: Fill): string | null {
  return stillPaintOf(node, paint, OPEN_PENCIL_PLUGIN_DATA.pictureOriginal)?.original ?? null
}

/** The pictures the edited ones a node's fills and strokes show came from, by their hashes. */
export function pictureOriginalHashes(
  node: Pick<SceneNode, 'pluginData' | 'fills' | 'strokes'>
): string[] {
  const shown = new Set([...node.fills, ...node.strokes].map((paint) => paint.imageHash))
  return readStillPaints(node, OPEN_PENCIL_PLUGIN_DATA.pictureOriginal)
    .filter((entry) => shown.has(entry.image))
    .map((entry) => entry.original)
}

/**
 * The changes that make fill `index` of `node` show the picture `image`, and remember `original`
 * as the one it came from. The original itself, or no original, leaves nothing to go back to.
 */
export function pictureChanges(
  node: Pick<SceneNode, 'pluginData' | 'fills' | 'strokes'>,
  index: number,
  fill: Fill,
  original: string | null
): Pick<SceneNode, 'fills' | 'pluginData'> {
  const fills = node.fills.with(index, fill)
  const image = fill.imageHash
  const edited = image && original && original !== image ? [{ image, original }] : []
  return {
    fills,
    pluginData: withStillPaints(
      node,
      [...fills, ...node.strokes],
      OPEN_PENCIL_PLUGIN_DATA.pictureOriginal,
      edited
    )
  }
}
