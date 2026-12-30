import type { TileEdit } from '../edit'
import { FULL_MASK_TILE, type Mask } from '../mask/mask'
import type { PixelRect, TileGrid } from '../tiles'
import { SLICE_MS, sendInSlices, type OpenJob, type WorkerPool } from '../worker/pool'
import { DabPath, type Brush, type PenPoint } from './brush'
import { dabTiles, isMine } from './part'
import { StrokePreview, type PreviewTarget } from './preview'

/**
 * A stroke for big brushes: the page only shows it on the level that is on screen, while workers
 * work it out at full size. The result is the same, byte for byte, as that of `Stroke`.
 *
 * The full picture is not touched. Until the edit of `finish` has been applied, no other change
 * may be made to it. Where there are no workers, `Stroke` does the job.
 */
export class SplitStroke {
  private readonly path: DabPath
  private readonly jobs: OpenJob<'stroke'>[]
  private readonly sent = new Set<number>()
  /** Tiles that still have to go to their worker. */
  private readonly waiting: (() => void)[] = []
  /** All dabs so far, for a preview that starts in the middle of the stroke. */
  private readonly dabs: Float64Array<ArrayBuffer>[] = []
  private preview: StrokePreview | null = null

  constructor(
    private readonly grid: TileGrid,
    private readonly brush: Brush,
    private readonly selection: Mask | null,
    pool: WorkerPool,
    target: PreviewTarget | null = null
  ) {
    const { width, height } = grid
    const count = pool.ports.length
    if (count === 0) throw new RangeError('A split stroke needs at least one worker')
    this.path = new DabPath(brush)
    this.jobs = pool.ports.map((port, index) =>
      pool.open(
        'stroke',
        { width, height, brush, share: { index, count }, selected: selection !== null },
        port
      )
    )
    if (target) this.show(target)
  }

  /** Shows the whole stroke so far on another level or another part of the picture. */
  show(target: PreviewTarget): number[] {
    const old = this.preview?.end() ?? []
    this.preview = new StrokePreview(target, this.brush)
    for (const dabs of this.dabs) this.preview.stamp(dabs)
    return old
  }

  add(x: number, y: number, pressure = 1): void {
    this.path.add({ x, y, pressure })
    this.stamp()
  }

  line(from: PenPoint, to: PenPoint): void {
    this.path.line(from, to)
    this.stamp()
  }

  /**
   * Once per frame: shows what is new, within about `budget` milliseconds, and hands tiles to
   * the workers. Returns the changed part of each of the level's tiles.
   */
  flush(budget = 8): Map<number, PixelRect> {
    const changed = this.preview?.flush(budget) ?? new Map<number, PixelRect>()
    const start = performance.now()
    while (this.waiting.length > 0 && performance.now() - start < SLICE_MS / 2) {
      this.waiting.shift()?.()
    }
    return changed
  }

  /** Whether `flush` has to be called again although the pen rests. */
  get unfinished(): boolean {
    return this.waiting.length > 0 || (this.preview?.unfinished ?? false)
  }

  /** The finished stroke. It is not applied yet, and the preview stays until `endPreview`. */
  async finish(): Promise<TileEdit> {
    this.path.finish()
    this.stamp()
    await sendInSlices(this.waiting.splice(0))
    const parts = await Promise.all(this.jobs.map((job) => job.run()))
    const edit: TileEdit = { before: new Map(), after: new Map() }
    for (const [key, tile] of parts.flat()) {
      edit.before.set(key, this.grid.tiles.get(key))
      edit.after.set(key, tile)
    }
    return edit
  }

  /** Puts the level's old tiles back and names them. */
  endPreview(): number[] {
    const keys = this.preview?.end() ?? []
    this.preview = null
    return keys
  }

  /** Stops everything. The full picture was never touched. Returns the level's old tiles. */
  cancel(): number[] {
    this.waiting.length = 0
    for (const job of this.jobs) job.drop()
    return this.endPreview()
  }

  private stamp(): void {
    const dabs = this.path.take()
    if (dabs.length === 0) return
    this.dabs.push(dabs)
    this.preview?.stamp(dabs)
    for (const job of this.jobs) job.data(dabs)
    for (const key of dabTiles(dabs, this.grid.width, this.grid.height)) this.send(key)
  }

  private send(key: number): void {
    if (this.sent.has(key)) return
    this.sent.add(key)
    const picked = this.selection?.tiles.get(key)
    if (this.selection && !picked) return
    const count = this.jobs.length
    const job = this.jobs.find((_, index) => isMine(key, { index, count }))
    const bytes = this.grid.tiles.get(key)
    if (!job) return
    if (bytes) this.waiting.push(() => job.tile({ set: 'pixels', key, bytes }))
    if (picked) {
      const part = picked === FULL_MASK_TILE ? null : picked
      this.waiting.push(() => job.tile({ set: 'selection', key, bytes: part }))
    }
  }
}
