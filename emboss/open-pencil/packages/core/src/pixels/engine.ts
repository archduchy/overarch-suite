import { delay, memoize } from 'es-toolkit'

import { TileGrid, type WorkerPool } from '@open-pencil/pixels'
import {
  followedDrawing,
  whenDrawingAnew,
  type SceneGraph,
  type SceneNode
} from '@open-pencil/scene-graph'
import { getWorldMatrix } from '@open-pencil/scene-graph/coordinate'
import { pictureChanges, pictureOriginalOf, recipeChanges } from '@open-pencil/scene-graph/pictures'

import { showPaintedPictures } from '#core/canvas/images/painted'
import { BLACK } from '#core/constants'
import { recordEdit } from '#core/editor/history/edit'
import type { EditorContext } from '#core/editor/types'

import { decodePicture } from './decode'
import type { SessionHost } from './host'
import type { JournalRoot } from './journal/files'
import { JournalKeeper } from './journal/keeper'
import type { PicturePlace } from './journal/notes'
import { lostPictures, type FoundPicture, type LostPicture } from './journal/recover'
import { PictureLimit, type NamedStep, type PictureLimits } from './limit'
import { noteOpenPicture } from './open-sessions'
import { ensurePictureStore } from './open-store'
import type { PartStates, ShownPicture } from './recipe/layer'
import {
  isSameLayerPicture,
  layerPictureOf,
  partIn,
  partsOf,
  type LayerPicture,
  type PartName,
  type RecipeParts
} from './recipe/parts'
import { RecipeResults } from './recipe/results'
import { Session } from './session'
import { ShownPictures } from './show/shown'
import type { PictureState, PictureStore } from './store'
import type { PictureSession } from './types'
import { workerPictureWork } from './work/client'
import { workerStrokePool } from './work/strokes/pool'
import { createPictureWork, type PictureWork } from './work/work'

/** How long painting pauses before the picture's file is made ahead of a save. */
const PACK_DELAY = 400

export interface JournalOptions {
  /** The id the document's recovery copy has, under which its journal is found again. */
  id: () => string
  /** Where journals are kept; the browser's private storage without it. */
  root?: JournalRoot
  /** Called when a picture is opened, so a copy of the document exists before it changes. */
  opened?: () => void
  /** Called when none is open any more. A copy made only for painting is of no use then. */
  closed?: () => void
  /**
   * The ids of the documents that can still be recovered, or null when that is not known; the
   * journals of others are removed.
   */
  recoverable?: () => Promise<readonly string[] | null>
}

export interface EngineOptions {
  journal: JournalOptions | null
  limits: Partial<PictureLimits>
  /** Workers for big brushes other than the browser's own. */
  workers: WorkerPool | null
  refusal: (nodeId: string) => string | null
  updateNode: (id: string, changes: Partial<SceneNode>, label: string) => void
  /** Tells the person something they should know, in plain words. */
  notify: (message: string) => void
}

const SHORTENED =
  'The painting history was too large, so the oldest painting steps can no longer be undone.'

/** A picture brought back, by the names it has in this document. */
interface MadeAgain extends ShownPicture {
  width: number
  height: number
}

/** Everything painting needs for one document, made when the first of its pictures is opened. */
export class PictureEngine implements SessionHost {
  readonly graph: SceneGraph
  readonly store: PictureStore
  readonly shown: ShownPictures
  readonly results: RecipeResults
  readonly limit: PictureLimit
  session: Session | null = null
  private journal: JournalKeeper | null = null
  /** The painted pictures layers show now. */
  private readonly used: () => Set<string>
  private readonly work: PictureWork | null
  private readonly inWorker: boolean
  private readonly unsubscribe: (() => void)[]
  private packing: ReturnType<typeof setTimeout> | undefined
  private disposed = false
  /** Whether the host was told to keep a copy of the document beside the journal. */
  private hasCopy = false

  constructor(
    readonly ctx: EditorContext,
    private readonly options: EngineOptions
  ) {
    const { graph, undo } = ctx
    this.graph = graph
    const images = ensurePictureStore(graph)
    this.store = images.store
    this.used = () => images.used()
    const worker = workerPictureWork()
    const root = options.journal?.root
    this.inWorker = worker !== null && !root
    this.work = root ? createPictureWork(root) : worker
    if (worker) {
      this.store.packBand = (tiles, width, rows) => worker.packBand(tiles, width, rows)
    }
    this.store.load = (name) => this.fetch(name)
    this.shown = new ShownPictures(this.store, () => ctx.getRenderers())
    showPaintedPictures(graph, this.shown)
    this.results = new RecipeResults(this.store, this.strokeWorkers, (name) => this.stateOf(name))
    this.limit = new PictureLimit(
      graph,
      undo,
      this.store,
      () => this.session?.names ?? [],
      this.used,
      (state) => this.shown.forget(state.name),
      () => options.notify(SHORTENED)
    )
    Object.assign(this.limit.limits, options.limits)
    const follow = (node: SceneNode) => this.follow(node.id)
    this.unsubscribe = [
      ctx.onEditorEvent('node:updated', (id) => this.follow(id)),
      ctx.onEditorEvent('node:created', follow),
      ctx.onEditorEvent('node:deleted', (id) => this.follow(id))
    ]
    this.endWhenShared()
  }

  /** Ends the session once others can change the document too; its last stroke is kept. */
  private endWhenShared(): void {
    whenDrawingAnew(this.graph, 'painting', () => {
      if (this.disposed) return
      if (followedDrawing(this.graph)) this.session?.finish()
      this.endWhenShared()
    })
  }

  get hasUnsaved(): boolean {
    return this.journal?.hasUnsaved ?? false
  }

  refusal = (nodeId: string): string | null => this.options.refusal(nodeId)

  updateNode = (id: string, changes: Partial<SceneNode>, label: string): void =>
    this.options.updateNode(id, changes, label)

  strokeWorkers = (): WorkerPool | null => this.options.workers ?? workerStrokePool()

  /** Gets back pixels that memory let go of: a state's from the journal, an original's file. */
  private async fetch(name: string): Promise<TileGrid | null> {
    if (this.store.has(name)) return (await this.journal?.read(name)) ?? null
    const bytes = this.graph.images.get(name)
    return bytes ? decodePicture(bytes, this.ctx.getCk()) : null
  }

  /** The state that holds a picture, read from the document's file when it is not known yet. */
  private async stateOf(name: string): Promise<PictureState | null> {
    const known = this.store.get(name)
    if (known) return known
    const pixels = await this.fetch(name)
    return pixels && this.store.addOriginal(name, pixels)
  }

  async open(nodeId: string, part: PartName = 'source'): Promise<Session> {
    const before = this.session
    const selection = before?.nodeId === nodeId ? before.selection : null
    await before?.close()
    const node = this.graph.getNode(nodeId)
    const picture = node && layerPictureOf(node)
    if (!picture) throw new Error('This layer shows no picture.')
    if (part === 'mask' && !partIn(picture, 'mask')) throw new Error('This layer has no mask.')
    this.startPainting()
    const states = await this.statesIn(picture)
    // The layer may have changed while its picture was read.
    const refusal = this.refusal(nodeId)
    if (refusal || this.ctx.graph !== this.graph) throw new Error(refusal ?? 'The document closed.')
    const now = this.graph.getNode(nodeId)
    const shown = now && layerPictureOf(now)
    if (!shown || !isSameLayerPicture(shown, picture)) {
      throw new Error('The picture changed while it was being opened.')
    }
    const pixels = states[part]?.grid
    if (!pixels) throw new Error('The picture could not be read.')
    const { hash, recipe } = picture
    this.session = new Session(this, nodeId, part, { hash, recipe }, states, pixels)
    if (selection) this.session.startWith(selection)
    noteOpenPicture(this.graph, this.session)
    return this.session
  }

  /** The states a layer's picture is made from, with their pixels in memory. */
  private async statesIn(picture: LayerPicture): Promise<PartStates> {
    const [source, mask] = await Promise.all([
      this.withPixels(partIn(picture, 'source')),
      this.withPixels(partIn(picture, 'mask'))
    ])
    if (!source) throw new Error('The picture could not be read.')
    if (mask && (mask.width !== source.width || mask.height !== source.height)) {
      throw new Error('The mask has another size than the picture.')
    }
    return { source, mask }
  }

  /** The state of a picture with its pixels in memory; null when it has no name. */
  private async withPixels(name: string | null): Promise<PictureState | null> {
    if (!name) return null
    const state = await this.stateOf(name)
    const pixels = state?.grid ?? (state ? await this.store.pixels(name) : null)
    if (!pixels) throw new Error('The picture could not be read.')
    return state
  }

  finishShown = (nodeId: string, name: string): void => {
    void this.redrawFinished(nodeId, name).catch((error: unknown) => {
      console.warn('[Painting] A finished picture could not be worked out:', error)
    })
  }

  /** Draws a layer with its finished picture once that is there. */
  private async redrawFinished(nodeId: string, name: string): Promise<void> {
    await this.store.pixels(name)
    if (this.disposed || this.session?.name === name) return
    this.shown.forget(name)
    this.shown.redraw(nodeId, this.graph)
    this.ctx.requestRender()
  }

  private startJournal(): void {
    const { journal } = this.options
    if (this.journal || !journal || !this.work) return
    this.journal = new JournalKeeper(journal.id(), this.work, this.store, this.checkLimit)
    void this.journal.open().then(() => this.removeOrphans())
  }

  /** From here on what is painted can be brought back: by the journal beside a copy. */
  private startPainting(): void {
    this.startJournal()
    this.hasCopy = true
    this.options.journal?.opened?.()
  }

  /** Makes room when painted states take too much, those made without opening a picture too. */
  checkLimit = (): void => {
    if (this.disposed) return
    // States can leave memory only for a journal.
    if (this.limit.isOver) this.startJournal()
    this.limit.check(this.journal?.usable ? this.journal : null)
  }

  /** Removes journals that documents closed long ago left, as when the app ended abruptly. */
  private async removeOrphans(): Promise<void> {
    try {
      const keep = await this.options.journal?.recoverable?.()
      if (keep) await this.work?.removeOthers(keep)
    } catch (error) {
      console.warn('[Painting] Old journals could not be removed:', error)
    }
  }

  painted(
    { id, ...step }: NamedStep,
    { before, after }: { before: ShownPicture; after: ShownPicture }
  ): void {
    this.limit.painted.set(id, step)
    this.keep(step.nodeId, after, before)
    // The copy went when nothing painted was wanted any more, but painting went on.
    if (!this.hasCopy) this.startPainting()
    this.checkLimit()
    // Packed ahead where that costs this thread nothing, so a save or an export needs no wait.
    if (!this.inWorker) return
    clearTimeout(this.packing)
    this.packing = setTimeout(() => {
      void this.store.prepare([step.after]).catch((error: unknown) => {
        console.warn('[Painting] A picture could not be packed ahead:', error)
      })
    }, PACK_DELAY)
  }

  /** Notes what a layer shows from now on, unless its last note says so already. */
  private keep(nodeId: string, shown: ShownPicture | null, before?: ShownPicture): void {
    const { journal } = this
    if (!journal || journal.tracked(nodeId)?.hash === shown?.hash) return
    const node = this.graph.getNode(nodeId)
    // Undo and redo change the layer without a word of what it showed, which the last note tells.
    const past = before ?? journal.tracked(nodeId) ?? undefined
    journal.note(nodeId, shown, past, node && this.placeOf(node))
  }

  /** A painted layer changed, as by undo, or went: the journal follows it. */
  private follow(nodeId: string): void {
    const node = this.ctx.graph === this.graph ? this.graph.getNode(nodeId) : undefined
    if (node) this.bringBack(node)
    if (this.journal?.tracked(nodeId) === undefined) return
    this.keep(nodeId, (node && layerPictureOf(node)) ?? null)
  }

  /** Gets back pixels memory let go of when a layer shows them again, as after undo. */
  private bringBack({ id, fills }: SceneNode): void {
    // The open picture's own pixels are the session's.
    if (this.session?.nodeId === id) return
    for (const { imageHash } of fills) {
      if (!imageHash || !this.store.has(imageHash)) continue
      if (!this.store.get(imageHash)?.grid) void this.fetchFor(id, imageHash)
    }
  }

  private async fetchFor(nodeId: string, name: string): Promise<void> {
    try {
      const grid = await this.store.pixels(name)
      if (!grid || this.disposed) return
      this.shown.redraw(nodeId, this.graph)
      this.ctx.requestRender()
      this.checkLimit()
    } catch (error) {
      console.warn('[Painting] Pixels could not be read back:', error)
    }
  }

  private placeOf(node: SceneNode): PicturePlace {
    const [, , x, , , y] = getWorldMatrix(node, this.graph)
    const page = this.graph.pageOf(node.id) ?? this.graph.getPages()[0].id
    return { page, name: node.name, x, y, width: node.width, height: node.height }
  }

  ended(session: PictureSession): void {
    if (this.session !== session) return
    this.session = null
    noteOpenPicture(this.graph, null)
    this.options.journal?.closed?.()
  }

  /** Keeps `grid` as a picture of its own and gives the name a fill shows it by. */
  addPicture(grid: TileGrid): string {
    return this.store.add(grid).name
  }

  /** Whether every picture the document shows has its pixels before `within` ms are over. */
  async finished(within: number): Promise<boolean> {
    const { store } = this
    const waiting = [...this.used()].filter((name) => !store.readable(name))
    // One that cannot be made is for whoever writes the document to tell about.
    const made = Promise.allSettled(waiting.map((name) => store.pixels(name)))
    const late = new AbortController()
    try {
      const over = delay(within, { signal: late.signal }).then(() => false)
      return await Promise.race([made.then(() => true), over])
    } finally {
      late.abort()
    }
  }

  /** The document's file holds everything painted so far. */
  async saved(): Promise<void> {
    await this.journal?.saved()
  }

  /** Resolves once everything painted so far is in the journal. */
  async settled(): Promise<void> {
    await this.journal?.settled()
  }

  /**
   * Brings back what was painted after the copy this document was opened from was made. Gives how
   * many pictures that were.
   */
  async recover(): Promise<number> {
    const { journal } = this.options
    if (!journal || !this.work) return 0
    const id = journal.id()
    if (!(await this.work.journals()).includes(id)) return 0
    const summary = await this.work.openJournal(id)
    const lost = await lostPictures(summary, {
      pictures: this.pictures(),
      has: (name) => this.graph.images.has(name),
      pixels: (name) => this.fetch(name)
    })
    const found: { picture: LostPicture; shown: MadeAgain }[] = []
    const releases: (() => void)[] = []
    this.startPainting()
    try {
      for (const picture of lost) {
        const shown = await this.madeAgain(id, picture, (state) => {
          releases.push(this.store.reserve([state]))
        })
        if (shown) found.push({ picture, shown })
      }
      if (found.length === 0 || this.ctx.graph !== this.graph) return 0
      recordEdit(this.ctx, { label: 'Recover pictures', selection: 'keep', ownStep: true }, () => {
        for (const { picture, shown } of found) this.putBack(picture, shown)
      })
    } finally {
      for (const release of releases) release()
    }
    this.checkLimit()
    this.ctx.requestRender()
    return found.length
  }

  /**
   * A lost picture under names of this document, with what it is made from. Null when any of that
   * is gone: a picture without its mask, or a mask without its picture, is not what was painted.
   */
  private async madeAgain(
    id: string,
    { name, recipe }: LostPicture,
    keep: (state: PictureState) => void
  ): Promise<MadeAgain | null> {
    const bring = memoize(async (part: string): Promise<PictureState | null> => {
      const packed = await this.work?.readState(id, part)
      if (!packed) return this.stateOf(part)
      const grid = new TileGrid(packed.width, packed.height)
      for (const [key, tile] of packed.tiles) grid.tiles.set(key, tile)
      const state = this.store.add(grid)
      keep(state)
      return state
    })
    const source = await bring(recipe?.source ?? name)
    if (!source) return null
    const { width, height } = source
    if (!recipe) return { hash: source.name, recipe: null, width, height }
    const { mask, original, cut, ...rest } = partsOf(recipe)
    const image = mask && (await bring(mask.image))
    if (mask && (image?.width !== width || image.height !== height)) return null
    const parts: RecipeParts = { ...rest, source: source.name }
    if (mask && image) parts.mask = { ...mask, image: image.name }
    if (original && this.graph.images.has(original)) parts.original = original
    const [from, cutOut] = cut ? await Promise.all([bring(cut.from), bring(cut.made)]) : []
    if (from && cutOut) parts.cut = { from: from.name, made: cutOut.name }
    const made = this.results.add(parts)
    const result = this.store.get(made.shown)
    if (result) keep(result)
    if (!(await this.store.pixels(made.shown))) return null
    return { hash: made.shown, recipe: made, width, height }
  }

  private pictures(): FoundPicture[] {
    return [...this.graph.getAllNodes()].flatMap((node) => {
      const picture = layerPictureOf(node)
      if (!picture) return []
      const { hash, recipe } = picture
      return [{ node: node.id, hash, recipe, place: this.placeOf(node) }]
    })
  }

  private putBack({ node: nodeId, place }: LostPicture, shown: MadeAgain): void {
    const { hash, recipe } = shown
    const node = nodeId ? this.graph.getNode(nodeId) : undefined
    const picture = node && layerPictureOf(node)
    if (node && picture) {
      const fill = { ...picture.fill, imageHash: hash }
      const changes = recipe
        ? recipeChanges(node, picture.index, fill, recipe)
        : pictureChanges(node, picture.index, fill, pictureOriginalOf(node, picture.fill))
      this.graph.updateNode(node.id, changes)
      this.keep(node.id, { hash, recipe }, picture)
      return
    }
    const page = this.graph.getNode(place?.page ?? '') ?? this.graph.getPages()[0]
    const made = this.graph.createNode('RECTANGLE', page.id, {
      name: 'Recovered picture',
      x: place?.x ?? 0,
      y: place?.y ?? 0,
      width: place?.width ?? shown.width,
      height: place?.height ?? shown.height,
      fills: [pictureFill(hash)]
    })
    if (recipe) this.graph.updateNode(made.id, recipeChanges(made, 0, made.fills[0], recipe))
    this.keep(made.id, { hash, recipe })
  }

  /** Closes the open picture, and nothing painted so far is brought back after a crash. */
  async discard(): Promise<void> {
    this.session?.finish()
    this.hasCopy = false
    await this.journal?.discard()
  }

  /** Ends painting in this document. Work no save has stays in the journal, unless discarded. */
  async dispose(): Promise<void> {
    this.disposed = true
    clearTimeout(this.packing)
    for (const stop of this.unsubscribe) stop()
    this.session?.finish()
    const { journal } = this
    this.journal = null
    await journal?.close()
  }
}

/** A fill that shows the picture `name` on all of its layer. */
export function pictureFill(name: string): SceneNode['fills'][number] {
  return {
    type: 'IMAGE',
    color: { ...BLACK },
    opacity: 1,
    visible: true,
    imageHash: name,
    imageScaleMode: 'FILL'
  }
}
