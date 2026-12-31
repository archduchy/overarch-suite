import {
  Stroke,
  Transform,
  applyEdit,
  transformMask,
  type AffineMatrix,
  type Mask,
  type PenPoint,
  type Sampling,
  type TileEdit,
  type TileGrid
} from '@open-pencil/pixels'
import type { SceneNode } from '@open-pencil/scene-graph'
import MatrixMath from '@open-pencil/scene-graph/matrix'
import { pictureChanges, pictureOriginalOf } from '@open-pencil/scene-graph/pictures'
import type { Vector } from '@open-pencil/scene-graph/primitives'
import { randomHex } from '@open-pencil/std/random'

import { recordEdit } from '#core/editor/history/edit'

import { BigStroke, startBigStroke, type StrokeInput } from './big-stroke'
import { dropSelectionSteps } from './history'
import type { SessionHost } from './host'
import { canvasToPixel, pictureFillOf, pictureToCanvas, type PictureFill } from './placement'
import { PictureLevels, wholeTiles, type Changed } from './show/levels'
import type { LivePicture } from './show/shown'
import type { PictureState, PictureStore } from './store'
import type {
  PictureEvent,
  PictureSession,
  PictureStroke,
  PictureTransform,
  PixelColor,
  StrokeOptions
} from './types'
import { WaitingWork } from './waiting'

/** What is being drawn and not yet a step. */
interface Running {
  /** Brings the pixels up to date, and what is shown of `level` when that is about to be drawn. */
  show: (level: number | null) => void
  /** Ends it as it is. */
  end: () => void
  /** Ends it as if it never was. */
  cancel: () => void
}

/** A big brush's stroke that has ended, while workers finish its pixels. */
interface Finishing {
  show: (level: number) => void
  /** Finishes it here and now. */
  now: () => void
  /** Drops it. What waits for it goes on once `release` is called. */
  cancel: () => void
  release: () => void
}

/** The tiles in which two pictures of one size differ. */
function differing(a: TileGrid, b: TileGrid): number[] {
  const keys = new Set([...a.tiles.keys(), ...b.tiles.keys()])
  return [...keys].filter((key) => a.tiles.get(key) !== b.tiles.get(key))
}

export class Session implements PictureSession {
  readonly grid: TileGrid
  readonly live: LivePicture
  private state: PictureState
  private running: Running | null = null
  private finishing: Finishing | null = null
  private another: ReturnType<typeof setTimeout> | undefined
  private readonly work = new WaitingWork()
  /** Lets go on what waits for pixels being fetched, as undo went to a state memory let go of. */
  private fetching: (() => void) | null = null
  private masks = new Map<string, Mask>()
  private selectionId: string | null = null
  private readonly listeners = new Set<(event: PictureEvent) => void>()
  private readonly unsubscribe: (() => void)[]
  private isClosed = false

  constructor(
    private readonly host: SessionHost,
    readonly nodeId: string,
    state: PictureState,
    pixels: TileGrid
  ) {
    const { ctx, shown } = host
    this.state = state
    const levels = shown.takeStill(state.name)
    if (levels) shown.free(levels)
    this.grid = pixels.clone()
    this.live = {
      nodeId,
      levels: new PictureLevels(this.grid),
      name: state.name,
      ahead: false,
      settle: (level) => (this.finishing ?? this.running)?.show(level)
    }
    shown.live = this.live
    this.unsubscribe = [
      ctx.onEditorEvent('node:updated', (id) => {
        if (id === nodeId) this.follow()
      }),
      ctx.onEditorEvent('node:deleted', () => {
        if (!ctx.graph.getNode(nodeId)) this.end()
      }),
      ctx.onEditorEvent('graph:replaced', () => this.end()),
      ctx.undo.onBeforeHistory(() => this.endNow()),
      ctx.handleUndoChange('picture-selection', (change, side) => {
        if (change.nodeId === nodeId) this.select(side === 'before' ? change.before : change.after)
      })
    ]
    shown.redraw(nodeId, ctx.graph)
    ctx.requestRepaint()
  }

  get width(): number {
    return this.grid.width
  }

  get height(): number {
    return this.grid.height
  }

  /** Whether something is being drawn that is no step yet. */
  get drawing(): boolean {
    return this.running !== null || this.finishing !== null
  }

  /** The same with what is being worked out, and the strokes that wait for it. */
  get unfinished(): boolean {
    return this.drawing || this.work.busy
  }

  get closed(): boolean {
    return this.isClosed
  }

  /** The name of the picture the layer shows. */
  get name(): string {
    return this.state.name
  }

  get selection(): Mask | null {
    return (this.selectionId && this.masks.get(this.selectionId)) || null
  }

  subscribe(listener: (event: PictureEvent) => void): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  private emit(event: PictureEvent): void {
    for (const listener of this.listeners) listener(event)
  }

  // Selection

  setSelection(mask: Mask | null, label: string): void {
    this.assertOpen()
    if (mask && (mask.width !== this.width || mask.height !== this.height)) {
      throw new RangeError('The selection has another size than the picture.')
    }
    this.endNow()
    const current = this.selection
    if (mask === current || (mask && current?.equals(mask))) return
    this.host.ctx.undo.pushStep({ label, changes: [this.selectionChange(mask)] })
  }

  /** Selects `mask` and gives the change that undo keeps. */
  private selectionChange(mask: Mask | null) {
    const before = this.selectionId
    const after = mask && randomHex(8)
    if (mask && after) this.masks.set(after, mask)
    this.select(after)
    return { kind: 'picture-selection' as const, nodeId: this.nodeId, before, after }
  }

  private select(id: string | null): void {
    if (id === this.selectionId) return
    this.selectionId = id
    this.emit('selection')
    this.host.ctx.requestRepaint()
  }

  // Painting

  beginStroke(options: StrokeOptions): PictureStroke {
    this.assertOpen()
    this.running?.end()
    const { label, ...brush } = options
    const name = label ?? (brush.erase ? 'Erase' : 'Paint')
    let stroke: Stroke | BigStroke | null = null
    let over = false
    const drawing = (use: (stroke: StrokeInput) => void) => {
      if (over) return
      this.whenReady(() => {
        if (stroke) use(stroke)
      })
    }
    const running: Running = {
      show: (level) => {
        if (stroke instanceof BigStroke) {
          if (level !== null) this.showBig(stroke, level)
        } else if (stroke) this.touch(stroke.flush())
      },
      end: () => {
        finish((drawn) => {
          if (drawn instanceof BigStroke) this.finishBig(name, drawn)
          else this.commit(name, drawn.finish())
        })
      },
      cancel: () => {
        finish((drawn) => {
          if (drawn instanceof BigStroke) this.cancelBig(drawn)
          else this.show(wholeTiles(drawn.cancel()))
        })
      }
    }
    const finish = (how: (stroke: Stroke | BigStroke) => void) => {
      if (over) return
      over = true
      if (this.running === running) this.running = null
      this.whenReady(() => {
        if (stroke) how(stroke)
      })
    }
    this.running = running
    this.whenReady(() => {
      const { shown, strokeWorkers } = this.host
      const { levels } = this.live
      stroke =
        startBigStroke(levels, brush, this.selection, strokeWorkers, (level, changed) =>
          shown.touchLevel(levels, level, changed)
        ) ?? new Stroke(this.grid, brush, this.selection)
    })
    return {
      add: (points) => {
        drawing((drawn) => {
          for (const { x, y, pressure } of points) drawn.add(x, y, pressure)
          this.advance()
        })
      },
      line: (from: PenPoint, to: PenPoint) => {
        drawing((drawn) => {
          drawn.line(from, to)
          this.advance()
        })
      },
      end: running.end,
      cancel: running.cancel
    }
  }

  private showBig(stroke: BigStroke, level: number): void {
    if (stroke.show(level)) return
    // There was no time for all of it: the next frame goes on, even while the pen rests.
    clearTimeout(this.another)
    this.another = setTimeout(() => {
      if (this.running || this.finishing) this.advance()
    })
  }

  /** The grid never held the stroke, so it is what the layer's state says again. */
  private cancelBig(stroke: BigStroke): void {
    const { ctx, shown } = this.host
    stroke.cancel()
    this.live.ahead = false
    shown.redraw(this.nodeId, ctx.graph)
    ctx.requestRepaint('scene')
    this.emit('pixels')
  }

  /** Makes a big brush's stroke a step once its pixels are there; what comes next waits for it. */
  private finishBig(name: string, stroke: BigStroke): void {
    const release = this.work.hold()
    const over = (then: () => void) => {
      if (this.finishing !== finishing) return
      this.finishing = null
      try {
        then()
      } finally {
        release()
      }
    }
    const finishing: Finishing = {
      show: (level) => this.showBig(stroke, level),
      now: () => over(() => this.commit(name, stroke.now())),
      cancel: () => {
        this.finishing = null
        this.cancelBig(stroke)
      },
      release
    }
    this.finishing = finishing
    stroke
      .finish()
      .then(
        (edit) =>
          over(() => {
            stroke.hide()
            this.commit(name, edit)
          }),
        // A worker stopped: the page does it alone.
        () => finishing.now()
      )
      .catch((error: unknown) => {
        console.warn('[Painting] A stroke could not be kept:', error)
      })
  }

  /** Ends what is being drawn, with its pixels there on return. */
  private endNow(): void {
    this.running?.end()
    while (this.finishing) this.finishing.now()
  }

  beginTransform({ copy = false, label = 'Transform pixels' } = {}): PictureTransform {
    this.assertOpen()
    this.endNow()
    if (this.work.busy) throw new Error('The picture is still being worked on.')
    const { selection } = this
    const transform = new Transform(this.grid, selection, copy)
    let next: { matrix: AffineMatrix; how: Sampling } | null = null
    let last: { matrix: AffineMatrix; how: Sampling } | null = null
    const flush = (): Changed => {
      if (!next) return new Map()
      last = next
      next = null
      return transform.preview(last.matrix, last.how)
    }
    const over = () => {
      const was = this.running === running
      if (was) this.running = null
      return !was
    }
    const running: Running = {
      show: () => this.touch(flush()),
      end: () => {
        if (over()) return
        this.show(flush())
        const edit = transform.finish()
        const moved = selection && last && transformMask(selection, last.matrix, last.how)
        this.commit(label, edit, moved)
      },
      cancel: () => {
        if (!over()) this.show(wholeTiles(transform.cancel()))
      }
    }
    this.running = running
    return {
      setMatrix: (matrix, how) => {
        if (this.running !== running) return
        next = { matrix, how }
        this.advance()
      },
      commit: running.end,
      cancel: running.cancel
    }
  }

  async apply(
    label: string,
    edit: (grid: TileGrid, selection: Mask | null) => TileEdit | Promise<TileEdit>
  ): Promise<void> {
    await this.rest()
    const release = this.work.hold()
    const { state } = this
    try {
      const made = await edit(this.grid.clone(), this.selection)
      this.assertOpen()
      // Undo may have gone to a state whose pixels are still on their way, so the tiles alone
      // would not tell.
      const isSame = [...made.before].every(([key, tile]) => this.grid.tiles.get(key) === tile)
      if (this.state !== state || !isSame) {
        throw new Error('The picture changed while this was being worked out.')
      }
      this.commit(label, made)
    } finally {
      release()
    }
  }

  /** Draws once the pixels are there, unless the session ended by then. */
  private whenReady(draw: () => void): void {
    this.work.run(() => {
      if (!this.isClosed) draw()
    })
  }

  /** More was drawn: the layer is drawn again, and its pixels are worked out just before that. */
  private advance(): void {
    const { ctx, shown } = this.host
    shown.leaveState(ctx.graph)
    shown.redraw(this.nodeId, ctx.graph)
    ctx.requestRepaint('scene')
    this.emit('pixels')
  }

  private touch(changed: Changed): void {
    this.host.shown.touch(this.live.levels, changed)
  }

  /** Shows tiles that hold other pixels now. */
  private show(changed: Changed): void {
    const { ctx, shown } = this.host
    if (changed.size === 0) return
    shown.touch(this.live.levels, changed)
    shown.redraw(this.nodeId, ctx.graph)
    ctx.requestRepaint('scene')
    this.emit('pixels')
  }

  /** Makes `edit` one undo step. The grid holds it already, or gets it here. */
  private commit(label: string, edit: TileEdit, selection: Mask | null = null): void {
    const { ctx, store, host } = { ...this.host, host: this.host }
    const changed = applyEdit(this.grid, edit, 'redo')
    this.show(wholeTiles(changed))
    const moves = selection !== null && selection !== this.selection
    const node = ctx.graph.getNode(this.nodeId)
    const picture = node && this.pictureOf(node)
    if (changed.length === 0 || !node || !picture) {
      this.live.ahead = false
      if (changed.length > 0) this.end()
      return
    }
    const before = this.state
    const state = store.add(this.grid, before)
    // Set first, so the layer's change is known for this one.
    this.adopt(state)
    try {
      const fill = { ...picture.fill, imageHash: state.name }
      const original = pictureOriginalOf(node, picture.fill) ?? originalName(before, store)
      recordEdit(ctx, { label, selection: 'keep', ownStep: true }, () => {
        host.updateNode(this.nodeId, pictureChanges(node, picture.index, fill, original), label)
      })
    } catch (error) {
      this.adopt(before)
      store.forget(state)
      this.takeOver(before.grid)
      throw error
    }
    if (moves) ctx.undo.extendLastStep({ label, changes: [this.selectionChange(selection)] })
    const step = ctx.undo.peekUndo()
    if (step)
      host.painted({ id: step.id, nodeId: this.nodeId, before: before.name, after: state.name })
  }

  private adopt(state: PictureState): void {
    this.state = state
    this.live.name = state.name
    this.live.ahead = false
  }

  /** The fill of the layer that shows this session's picture. */
  private pictureOf(node: SceneNode): PictureFill | null {
    const index = node.fills.findLastIndex((fill) => fill.imageHash === this.name)
    return index === -1 ? pictureFillOf(node) : { index, fill: node.fills[index], hash: this.name }
  }

  /** The layer changed: shows the state it shows now, as after undo, or ends. */
  private follow(): void {
    const { ctx, store } = this.host
    const node = ctx.graph.getNode(this.nodeId)
    const picture = node && this.pictureOf(node)
    if (picture?.hash === this.name) return
    const state = picture ? store.get(picture.hash) : undefined
    if (!state || state.width !== this.width || state.height !== this.height) {
      this.end()
      return
    }
    this.running?.cancel()
    const { finishing } = this
    finishing?.cancel()
    this.adopt(state)
    // Another undo may have been waiting for its pixels, which nothing waits for any more.
    const { fetching } = this
    this.fetching = null
    if (state.grid) this.takeOver(state.grid)
    else void this.fetchPixels(state)
    finishing?.release()
    fetching?.()
  }

  /** Shows a state's pixels once they are back in memory; what comes next waits for them. */
  private async fetchPixels({ name }: PictureState): Promise<void> {
    const release = this.work.hold()
    this.fetching = release
    const grid = await this.host.store.pixels(name).catch((error: unknown) => {
      console.warn('[Painting] Pixels could not be read back:', error)
      return null
    })
    if (this.fetching !== release) return
    this.fetching = null
    this.takeOver(grid)
    release()
  }

  /** Makes the pixels those of `grid`, sharing its tiles. */
  private takeOver(grid: TileGrid | null): void {
    if (!grid) {
      this.end()
      return
    }
    const changed = differing(this.grid, grid)
    this.grid.tiles = new Map(grid.tiles)
    this.show(wholeTiles(changed))
  }

  // Reading

  colorAt(x: number, y: number): PixelColor {
    this.running?.show(null)
    return this.grid.colorAt(Math.floor(x), Math.floor(y))
  }

  private placed() {
    const { graph } = this.host.ctx
    const node = graph.getNode(this.nodeId)
    const picture = node && this.pictureOf(node)
    if (!node || !picture) return null
    const matrix = pictureToCanvas(graph, node, picture.fill, this.width, this.height)
    return { matrix, fill: picture.fill }
  }

  toPixel(point: Vector): Vector {
    const placed = this.placed()
    if (!placed) return { x: -1, y: -1 }
    return canvasToPixel(placed.matrix, placed.fill, this.width, this.height, point)
  }

  toCanvas(point: Vector): Vector {
    const placed = this.placed()
    if (!placed) return { x: 0, y: 0 }
    const [x, y] = MatrixMath.mapPoints(placed.matrix, [point.x, point.y])
    return { x, y }
  }

  // Ending

  private assertOpen(): void {
    if (this.isClosed) throw new Error('This picture is no longer open.')
    const refusal = this.host.refusal(this.nodeId)
    if (refusal) throw new Error(refusal)
  }

  /** Ends a stroke in progress and resolves once `grid` holds all its pixels. */
  async rest(): Promise<void> {
    this.assertOpen()
    this.running?.end()
    await this.work.idle()
    this.assertOpen()
  }

  async close(): Promise<void> {
    if (this.isClosed) return
    this.running?.end()
    await this.work.idle()
    this.end()
  }

  /** Ends at once, with a stroke in progress as it is. */
  finish(): void {
    if (this.isClosed) return
    this.endNow()
    this.end()
  }

  /** Ends at once. A stroke in progress goes, as the layer it was on did. */
  private end(): void {
    if (this.isClosed) return
    this.running?.cancel()
    this.finishing?.cancel()
    clearTimeout(this.another)
    this.isClosed = true
    // Whoever waits for this picture would wait for good.
    this.work.close()
    for (const stop of this.unsubscribe) stop()
    const { ctx, shown, store } = this.host
    if (shown.live === this.live) shown.live = null
    // What is on screen stays there, unless the pixels are not those of a state.
    if (store.has(this.name) && !this.live.ahead) shown.keep(this.name, this.live.levels)
    else shown.free(this.live.levels)
    shown.redraw(this.nodeId, ctx.graph)
    this.selectionId = null
    this.masks.clear()
    dropSelectionSteps(ctx.undo, this.nodeId)
    this.host.ended(this)
    this.emit('closed')
    this.listeners.clear()
    ctx.requestRepaint()
  }
}

/** The name of the picture painting began with: a stored image, never a painted state. */
function originalName(state: PictureState, store: PictureStore): string | null {
  return store.has(state.name) ? null : state.name
}
