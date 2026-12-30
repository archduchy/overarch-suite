import {
  Stroke,
  SplitStroke,
  shrinkMask,
  type Brush,
  type Mask,
  type TileEdit,
  type TileGrid,
  type WorkerPool
} from '@open-pencil/pixels'

import { wholeTiles, type Changed, type PictureLevels } from './show/levels'

/** From this size on a brush is too slow for the page alone, on a picture this large. */
const BIG_BRUSH = 400
const BIG_PICTURE = 1_000_000

export type StrokeInput = Pick<Stroke, 'add' | 'line'>

const isBigBrush = ({ size }: Brush, { width, height }: TileGrid): boolean =>
  size >= BIG_BRUSH && width * height >= BIG_PICTURE

/**
 * A stroke of a big brush. The page shows it on the level that is on screen, and workers work the
 * pixels out, so they reach the grid only when it has ended. What the pen did is kept, so the page
 * can always do it alone, with the same bytes, when the pixels are needed at once or a worker
 * stops.
 */
export class BigStroke implements StrokeInput {
  private readonly split: SplitStroke
  private readonly inputs: ((stroke: StrokeInput) => void)[] = []
  private level: number | null = null

  constructor(
    private readonly levels: PictureLevels,
    private readonly brush: Brush,
    private readonly selection: Mask | null,
    pool: WorkerPool,
    /** Says which tiles of a level show something else now. */
    private readonly touch: (level: number, changed: Changed) => void
  ) {
    this.split = new SplitStroke(levels.grid, brush, selection, pool)
  }

  add(...point: Parameters<Stroke['add']>): void {
    this.inputs.push((stroke) => stroke.add(...point))
    this.split.add(...point)
  }

  line(...ends: Parameters<Stroke['line']>): void {
    this.inputs.push((stroke) => stroke.line(...ends))
    this.split.line(...ends)
  }

  /** Brings `level` up to date; false when there was no time for all of it. */
  show(level: number): boolean {
    if (level !== this.level) {
      this.uncover(
        this.split.show({
          level: this.levels.coverLevel(level),
          scale: 1 / 2 ** level,
          selection: this.selection && shrinkMask(this.selection, level)
        })
      )
      this.level = level
    }
    this.touch(level, this.split.flush())
    return !this.split.unfinished
  }

  /** The whole stroke, not applied yet. What is shown stays until `hide`. */
  finish(): Promise<TileEdit> {
    return this.split.finish()
  }

  /** The whole stroke at once, worked out here. */
  now(): TileEdit {
    this.cancel()
    const stroke = new Stroke(this.levels.grid.clone(), this.brush, this.selection)
    for (const put of this.inputs) put(stroke)
    return stroke.finish()
  }

  cancel(): void {
    this.uncover(this.split.cancel())
    this.levels.uncover()
  }

  /** Shows the picture's own pixels again. */
  hide(): void {
    this.uncover(this.split.endPreview())
    this.levels.uncover()
  }

  private uncover(keys: Iterable<number>): void {
    if (this.level !== null) this.touch(this.level, wholeTiles(keys))
  }
}

/** A stroke that workers draw, when the brush is worth it and there are any; else null. */
export function startBigStroke(
  levels: PictureLevels,
  brush: Brush,
  selection: Mask | null,
  workers: () => WorkerPool | null,
  touch: (level: number, changed: Changed) => void
): BigStroke | null {
  const pool = isBigBrush(brush, levels.grid) ? workers() : null
  if (!pool) return null
  try {
    return new BigStroke(levels, brush, selection, pool, touch)
  } catch (error) {
    console.warn('[Painting] The painting workers could not be used:', error)
    return null
  }
}
