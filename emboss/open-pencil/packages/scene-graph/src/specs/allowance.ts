import { OWN_EDIT } from '../cause'
import { mayDrawFollowed } from '../followed-drawing'
import type { SceneGraph } from '../graph'

/** What a layer a spec's block is drawn as takes, in the document and in memory. */
const LAYER_BYTES = 15_000
/** The same for a character, held once by the graph and once by the document others share. */
const CHARACTER_BYTES = 4
/** The same for a stretch of characters with a style of its own. */
const RUN_BYTES = 500

/** How much a block, or a part of one, is drawn as. */
export interface SpecDrawing {
  layers?: number
  characters?: number
  runs?: number
}

/** What a drawing takes in all, in bytes. */
export const specDrawingBytes = ({ layers = 0, characters = 0, runs = 0 }: SpecDrawing) =>
  layers * LAYER_BYTES + characters * CHARACTER_BYTES + runs * RUN_BYTES

/**
 * Whether a block may be drawn as `next`. What it was drawn as before goes, but a shared document
 * remembers that it was there, so drawing it again costs as much each time. What the person here
 * changes is always drawn; for what others change, a block stays as it is once there is no room.
 */
export function maySpecDraw(graph: SceneGraph, next: SpecDrawing): boolean {
  const { cause } = graph
  return cause === OWN_EDIT || mayDrawFollowed(graph, specDrawingBytes(next), cause)
}
