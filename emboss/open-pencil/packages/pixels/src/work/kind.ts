import type { Mask, MaskTile } from '../mask/mask'
import type { Tile, TileGrid } from '../tiles'

/** How many pixels a picture or a mask has. */
export interface Size {
  width: number
  height: number
}

/** The tiles an answer needs, or all of them. */
export type Near = readonly number[] | 'all'

/** Pixels on each side of a picture. */
export interface Edges {
  left: number
  top: number
  right: number
  bottom: number
}

export const NO_EDGES: Edges = { left: 0, top: 0, right: 0, bottom: 0 }

/**
 * What a piece of work looks at, by names its kind gives them: `picture`, `mask`, `selection`,
 * `cover`. All tiles must be finished ones; a tile a stroke still paints on may not go in.
 */
export interface WorkInputs {
  pictures: Record<string, TileGrid>
  masks: Record<string, Mask>
}

/**
 * What comes out for one tile. Null: the tile is empty now. Left out: it stays as it was, or the
 * kind makes nothing of that sort. A returned tile is given away: nobody may change it after.
 */
export interface TileResult {
  tile?: Tile | null
  mask?: MaskTile | null
}

/**
 * A kind of work that is done tile by tile, in workers or on the page with the same bytes. The
 * answer for a tile may not depend on which tiles were asked for before it.
 */
export interface WorkKind<S> {
  /** The name in files and in messages to workers. It never changes. */
  readonly type: string
  /** Settings from anywhere, filled in and safe to use, or a RangeError. */
  check(stored: unknown): S
  /** The settings for the same picture `factor` times as large, for a small preview. */
  scaled(settings: S, factor: number): S
  /**
   * The tiles of an input that one tile of the answer needs. An input is needed whole for every
   * key or for none. `size` is that of the input. Throws a RangeError for a name it doesn't know.
   */
  needs(settings: S, input: string, key: number, size: Size): Near
  /** The tiles `open` itself looks at, when it does. They are there only while it runs. */
  needsToOpen?(settings: S, input: string, size: Size): Near
  /** How far the answer may go beyond the picture. */
  grows(settings: S): Edges
  /**
   * Gets ready and gives the function that makes the tiles. The inputs hold only the tiles that
   * were asked for; before each key they are exchanged in the same objects.
   */
  open(settings: S, inputs: WorkInputs): (key: number) => TileResult
}

export interface WorkOptions {
  signal?: AbortSignal
  /** Tiles to do before the others, such as those on the screen. */
  first?: readonly number[]
  onProgress?: (done: number, all: number) => void
}
