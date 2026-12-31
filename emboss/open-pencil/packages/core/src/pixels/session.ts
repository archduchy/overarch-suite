import { isEqual, omit } from 'es-toolkit'

import { applyEdit, type Mask, type TileEdit, type TileGrid } from '@open-pencil/pixels'
import {
  pictureChanges,
  pictureOriginalOf,
  recipeChanges,
  type LayerRecipe
} from '@open-pencil/scene-graph/pictures'
import type { Vector } from '@open-pencil/scene-graph/primitives'

import { recordEdit } from '#core/editor/history/edit'

import { Drawing, type TransformOptions } from './drawing'
import { dropSelectionSteps } from './history'
import type { SessionHost } from './host'
import { canvasPoint, pixelPoint } from './placement'
import { RecipeActions } from './recipe/actions'
import { OpenLayer, type NextPicture, type PartStates, type ShownPicture } from './recipe/layer'
import {
  differing,
  greyEdit,
  isSameLayerPicture,
  layerPictureOf,
  partIn,
  partsOf,
  recipeFrom,
  withPart,
  type LayerPicture,
  type PartName,
  type RecipeParts
} from './recipe/parts'
import { keepUncut, uncutPixels, type Uncut } from './recipe/uncut'
import { PictureSelection } from './selection'
import { PictureLevels, wholeTiles, type Changed } from './show/levels'
import type { LivePicture } from './show/shown'
import type { PictureState, PictureStore } from './store'
import type {
  ApplyOptions,
  PictureEvent,
  PictureSession,
  PictureStroke,
  PictureTransform,
  PixelColor,
  StrokeOptions
} from './types'

const CHANGED = 'The picture changed while this was being worked out.'

export class Session implements PictureSession {
  readonly grid: TileGrid
  readonly live: LivePicture
  readonly recipes: RecipeActions
  private readonly levels: PictureLevels
  private readonly layer: OpenLayer
  states: PartStates
  /** Counts the pictures the layer had, so slow work can tell that it changed meanwhile. */
  private version = 0
  private readonly drawn: Drawing
  /** Lets go on what waits for pixels being fetched, as undo went to a state memory let go of. */
  private fetching: (() => void) | null = null
  private readonly selected: PictureSelection
  private readonly listeners = new Set<(event: PictureEvent) => void>()
  private readonly unsubscribe: (() => void)[]
  private isClosed = false

  constructor(
    private readonly host: SessionHost,
    readonly nodeId: string,
    readonly part: PartName,
    picture: ShownPicture,
    states: PartStates,
    pixels: TileGrid
  ) {
    const { ctx, shown } = host
    this.states = states
    const levels = shown.takeStill(picture.hash)
    if (levels) shown.free(levels)
    this.grid = pixels.clone()
    this.levels = new PictureLevels(this.grid)
    this.live = {
      nodeId,
      levels: this.levels,
      name: picture.hash,
      ahead: false,
      settle: (level, visible) => {
        this.drawn.show(level)
        if (!this.layer.settle(level, visible)) this.drawn.drawAnother()
      }
    }
    this.layer = new OpenLayer(host, this.live, part, this.levels, picture, () => {
      shown.redraw(nodeId, ctx.graph)
      ctx.requestRepaint('scene')
    })
    this.drawn = new Drawing({
      session: this,
      levels: this.levels,
      workers: host.strokeWorkers,
      touch: (changed) => this.layer.touch(changed),
      touchLevel: (level, changed) => this.layer.touchLevel(level, changed),
      show: (changed) => this.show(changed),
      advance: () => this.advance(),
      undone: () => this.undone(),
      redraw: () => this.redraw(),
      commit: (label, edit, moved) => this.commit(label, edit, moved)
    })
    this.recipes = new RecipeActions(host, this)
    this.selected = new PictureSelection(nodeId, () => {
      this.emit('selection')
      ctx.requestRepaint()
    })
    shown.live = this.live
    this.layer.enter(picture, states)
    this.unsubscribe = [
      ctx.onEditorEvent('node:updated', (id) => {
        if (id === nodeId) this.follow()
      }),
      ctx.onEditorEvent('node:deleted', () => {
        if (!ctx.graph.getNode(nodeId)) this.end()
      }),
      ctx.onEditorEvent('graph:replaced', () => this.end()),
      ctx.undo.onBeforeHistory(() => this.drawn.endNow()),
      ctx.handleUndoChange('picture-selection', (change, side) => {
        if (change.nodeId !== nodeId) return
        this.selected.select(side === 'before' ? change.before : change.after)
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
    return this.drawn.isActive
  }

  /** The same with what is being worked out, and the strokes that wait for it. */
  get unfinished(): boolean {
    return this.drawing || this.drawn.work.busy
  }

  get closed(): boolean {
    return this.isClosed
  }

  /** The name of the picture the layer shows. */
  get name(): string {
    return this.layer.picture.hash
  }

  /** The names of the pictures it works with, which no undo step may hold yet. */
  get names(): string[] {
    return [
      this.name,
      this.states.source.name,
      ...(this.states.mask ? [this.states.mask.name] : [])
    ]
  }

  get recipe(): LayerRecipe | null {
    return this.layer.recipe
  }

  get selection(): Mask | null {
    return this.selected.mask
  }

  /** Goes on with the selection of the session before, for the other part of the same layer. */
  startWith(selection: Mask): void {
    if (selection.width === this.width && selection.height === this.height) {
      this.selected.start(selection)
    }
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
    this.drawn.endNow()
    const current = this.selection
    if (mask === current || (mask && current?.equals(mask))) return
    this.host.ctx.undo.pushStep({ label, changes: [this.selected.change(mask)] })
  }

  // Painting

  beginStroke(options: StrokeOptions): PictureStroke {
    this.assertOpen()
    return this.drawn.beginStroke(options)
  }

  beginTransform(options?: TransformOptions): PictureTransform {
    this.assertOpen()
    return this.drawn.beginTransform(options)
  }

  async apply(
    label: string,
    edit: (grid: TileGrid, selection: Mask | null) => TileEdit | Promise<TileEdit>,
    { signal, isCleanup = false }: ApplyOptions = {}
  ): Promise<void> {
    await this.exclusively(async (isUnchanged) => {
      signal?.throwIfAborted()
      const { recipe } = this
      const uncut =
        isCleanup && recipe?.cut ? await uncutPixels(partsOf(recipe), this.host.results) : null
      const made = await edit(this.grid.clone(), this.selection)
      signal?.throwIfAborted()
      this.assertOpen()
      // Undo may have gone to a state whose pixels are still on their way, so the tiles alone
      // would not tell.
      const isSame = [...made.before].every(([key, tile]) => this.grid.tiles.get(key) === tile)
      if (!isUnchanged() || !isSame) throw new Error(CHANGED)
      this.commit(label, made, null, uncut)
    })
  }

  /** Runs slow work on the picture while what is painted next waits for it. */
  async exclusively<T>(work: (isUnchanged: () => boolean) => Promise<T>): Promise<T> {
    await this.rest()
    const release = this.drawn.work.hold()
    const { version } = this
    try {
      return await work(() => this.version === version && !this.isClosed)
    } finally {
      release()
    }
  }

  /** More was drawn: the layer is drawn again, and its pixels are worked out just before that. */
  private advance(): void {
    const { ctx, shown } = this.host
    shown.leaveState(ctx.graph)
    shown.redraw(this.nodeId, ctx.graph)
    ctx.requestRepaint('scene')
    this.emit('pixels')
  }

  private redraw(): void {
    const { ctx, shown } = this.host
    shown.redraw(this.nodeId, ctx.graph)
    ctx.requestRepaint('scene')
  }

  /** What was drawn went before the grid held it, so that is what the layer's state says again. */
  private undone(): void {
    this.live.ahead = false
    this.redraw()
    this.emit('pixels')
  }

  /** Shows tiles that hold other pixels now. */
  private show(changed: Changed): void {
    if (changed.size === 0) return
    this.layer.touch(changed)
    this.redraw()
    this.emit('pixels')
  }

  /** Makes `edit` one undo step. The grid holds it already, or gets it here. */
  private commit(
    label: string,
    painted: TileEdit,
    selection: Mask | null = null,
    uncut: Uncut | null = null
  ): void {
    const { ctx, store, results } = this.host
    const edit = this.part === 'mask' ? greyEdit(painted) : painted
    const changed = applyEdit(this.grid, edit, 'redo')
    this.show(wholeTiles(changed))
    const moves = selection !== null && selection !== this.selection
    if (changed.length === 0) {
      this.live.ahead = false
      return
    }
    const state = store.add(this.grid, this.states[this.part] ?? undefined)
    const states = { ...this.states, [this.part]: state }
    const { recipe } = this
    const parts = recipe && withPart(partsOf(recipe), this.part, state.name)
    const kept = uncut && keepUncut(store, uncut)
    if (parts && kept) parts.cut = { from: kept.name, made: state.name }
    const next = parts && results.add(parts, recipe)
    const result = next && store.get(next.shown)
    const made = [state, ...(kept?.made ?? []), ...(result ? [result] : [])]
    this.record(label, { hash: next?.shown ?? state.name, recipe: next, states, made })
    if (moves) ctx.undo.extendLastStep({ label, changes: [this.selected.change(selection)] })
  }

  /** Makes the layer show `next` as one undo step, which leaves everything as it was if it fails. */
  record(label: string, next: NextPicture): void {
    const { ctx, store } = this.host
    const { picture } = this.layer
    const { states } = this
    const node = ctx.graph.getNode(this.nodeId)
    const now = node && layerPictureOf(node, picture.hash)
    if (!node || !now) {
      this.end()
      return
    }
    // Set first, so the layer's change is known for this one.
    this.adopt(next, next.states)
    try {
      const original = pictureOriginalOf(node, now.fill) ?? originalName(states.source, store)
      const fill = { ...now.fill, imageHash: next.hash }
      const recipe = next.recipe && withOriginal(next.recipe, original)
      this.layer.picture = { hash: next.hash, recipe }
      recordEdit(ctx, { label, selection: 'keep', ownStep: true }, () => {
        const changes = recipe
          ? recipeChanges(node, now.index, fill, recipe)
          : pictureChanges(node, now.index, fill, original)
        this.host.updateNode(this.nodeId, changes, label)
      })
    } catch (error) {
      this.adopt(picture, states)
      for (const state of next.made) store.forget(state)
      this.takeOver(states[this.part]?.grid ?? null)
      throw error
    }
    const step = ctx.undo.peekUndo()
    if (step) {
      const pictures = { before: picture, after: this.layer.picture }
      this.host.painted({ id: step.id, ...this.stepFrom(picture, states) }, pictures)
    }
    if (this.isClosed) return
    const grid = this.states[this.part]?.grid
    if (!grid) this.end()
    else {
      this.takeOver(grid)
      this.layer.enter(this.layer.picture, this.states)
    }
  }

  /** What the newest step changed, as the memory limit follows it. */
  private stepFrom(before: ShownPicture, was: PartStates) {
    const { picture } = this.layer
    const { source, mask } = this.states
    const parts: [from: string, to: string][] = []
    if (before.recipe && was.source !== source) parts.push([was.source.name, source.name])
    if (was.mask && mask && was.mask !== mask) parts.push([was.mask.name, mask.name])
    // The next cut tells from the picture the last one made what was painted since.
    const isFromCut = was.source !== source && before.recipe?.cut?.made === was.source.name
    // A step that did more than paint is one to go back to, however long ago it was.
    const isPainting =
      !isFromCut &&
      parts.every(([from]) => this.host.store.has(from)) &&
      (picture.recipe
        ? before.recipe !== null && isPaintedFrom(before.recipe, picture.recipe)
        : before.recipe === null)
    return { nodeId: this.nodeId, before: before.hash, after: picture.hash, parts, isPainting }
  }

  private adopt(picture: ShownPicture, states: PartStates): void {
    this.layer.picture = picture
    this.states = states
    this.version++
    this.live.name = picture.hash
    this.live.ahead = false
  }

  /** The layer changed: shows the state it shows now, as after undo, or ends. */
  private follow(): void {
    const { ctx } = this.host
    const node = ctx.graph.getNode(this.nodeId)
    const picture = node && layerPictureOf(node, this.name)
    if (picture && isSameLayerPicture(picture, this.layer.picture)) return
    const states = picture && this.statesOf(picture)
    if (!states) {
      this.end()
      return
    }
    const goOn = this.drawn.cancel()
    this.adopt({ hash: picture.hash, recipe: picture.recipe }, states)
    // Another undo may have been waiting for its pixels, which nothing waits for any more.
    const { fetching } = this
    this.fetching = null
    if (isInMemory(states)) this.arrive(states)
    else void this.fetchPixels(states)
    goOn()
    fetching?.()
  }

  /** The states a layer's picture is made from; null when this session cannot go on with them. */
  private statesOf(picture: LayerPicture): PartStates | null {
    const { store } = this.host
    if (!partIn(picture, this.part)) return null
    const source = store.get(partIn(picture, 'source') ?? picture.hash)
    const name = partIn(picture, 'mask')
    const mask = name ? store.get(name) : null
    if (!source || mask === undefined) return null
    const fits = (state: PictureState) => state.width === this.width && state.height === this.height
    return fits(source) && (!mask || fits(mask)) ? { source, mask } : null
  }

  /** Shows a state's pixels once they are back in memory; what comes next waits for them. */
  private async fetchPixels(states: PartStates): Promise<void> {
    const release = this.drawn.work.hold()
    this.fetching = release
    const { store } = this.host
    const names = [states.source.name, ...(states.mask ? [states.mask.name] : [])]
    await Promise.all(
      names.map((name) =>
        store.pixels(name).catch((error: unknown) => {
          console.warn('[Painting] Pixels could not be read back:', error)
        })
      )
    )
    if (this.fetching !== release) return
    this.fetching = null
    this.arrive(states)
    release()
  }

  private arrive(states: PartStates): void {
    this.takeOver((isInMemory(states) && states[this.part]?.grid) || null)
    if (!this.isClosed) this.layer.enter(this.layer.picture, states)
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
    this.drawn.flush()
    return this.grid.colorAt(Math.floor(x), Math.floor(y))
  }

  toPixel(point: Vector): Vector {
    return pixelPoint(this.host.ctx.graph, this, point)
  }

  toCanvas(point: Vector): Vector {
    return canvasPoint(this.host.ctx.graph, this, point)
  }

  shownPixels(): TileGrid {
    this.drawn.flush()
    return this.part === 'source' ? this.layer.shownPixels(this.grid) : this.grid
  }

  previewMask(mask: Parameters<OpenLayer['preview']>[0]): void {
    this.assertOpen()
    this.layer.preview(mask)
    if (mask) this.advance()
    else {
      this.live.ahead = this.drawing
      this.redraw()
    }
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
    this.drawn.end()
    await this.drawn.work.idle()
    this.assertOpen()
  }

  async close(): Promise<void> {
    if (this.isClosed) return
    this.drawn.end()
    await this.drawn.work.idle()
    this.end()
  }

  /** Ends at once, with a stroke in progress as it is. */
  finish(): void {
    if (this.isClosed) return
    this.drawn.endNow()
    this.end()
  }

  /** Ends at once. A stroke in progress goes, as the layer it was on did. */
  private end(): void {
    if (this.isClosed) return
    this.drawn.cancel()
    this.isClosed = true
    this.drawn.close()
    for (const stop of this.unsubscribe) stop()
    const { ctx, shown, store } = this.host
    if (shown.live === this.live) shown.live = null
    // What is on screen stays there, unless the pixels are not those of a state.
    if (store.has(this.name) && !this.live.ahead) {
      shown.keep(this.name, this.live.levels)
      if (!this.layer.isSettled) this.host.finishShown(this.nodeId, this.name)
    } else shown.free(this.live.levels)
    this.layer.close()
    shown.redraw(this.nodeId, ctx.graph)
    this.selected.clear()
    dropSelectionSteps(ctx.undo, this.nodeId)
    this.host.ended(this)
    this.emit('closed')
    this.listeners.clear()
    ctx.requestRepaint()
  }
}

/** Whether the pixels of all parts are in memory. */
function isInMemory({ source, mask }: PartStates): boolean {
  return Boolean(source.grid) && (mask === null || Boolean(mask.grid))
}

/** The name of the picture painting began with: a stored image, never a painted state. */
function originalName(state: PictureState, store: PictureStore): string | null {
  return store.has(state.name) ? null : state.name
}

function withOriginal(recipe: LayerRecipe, original: string | null): LayerRecipe {
  if (recipe.original || !original) return recipe
  return recipeFrom({ ...partsOf(recipe), original }, recipe.shown)
}

/** Whether two recipes differ in nothing but which pixels were painted. */
function isPaintedFrom(before: LayerRecipe, after: LayerRecipe): boolean {
  const plain = ({ source: _source, mask, ...parts }: RecipeParts) => ({
    ...parts,
    mask: mask && omit(mask, ['image'])
  })
  return isEqual(plain(partsOf(before)), plain(partsOf(after)))
}
