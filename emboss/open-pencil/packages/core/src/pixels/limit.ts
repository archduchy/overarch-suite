import { isEqual } from 'es-toolkit'

import type { SceneGraph } from '@open-pencil/scene-graph'

import { BROWSER_NAVIGATOR } from '#core/constants'
import type { DocumentChange, LayerUpdate, StoredLayer } from '#core/editor/history/document-change'
import type { EditorUndoManager, EditorUndoStep, UndoChange } from '#core/editor/history/step'

import type { JournalKeeper } from './journal/keeper'
import { renamed } from './names'
import type { PictureState, PictureStore } from './store'

const GB = 1024 ** 3

export interface PictureLimits {
  /** Bytes of pixels kept in memory for all states of a document. */
  memory: number
  /** Bytes the journal may take on disk before old steps go. */
  journal: number
}

/** 1 GB of memory, less on a computer that has little. */
export function defaultLimits(): PictureLimits {
  const memory: unknown = BROWSER_NAVIGATOR && Reflect.get(BROWSER_NAVIGATOR, 'deviceMemory')
  const gigabytes = typeof memory === 'number' ? memory : 8
  let share = 1
  if (gigabytes <= 4) share = 0.5
  if (gigabytes <= 2) share = 0.25
  return { memory: share * GB, journal: 4 * GB }
}

/** How many painted steps stay without a journal, however much memory they take. */
const NEAREST = 3

/** A journal that grew by less than this share of its limit is not worth going through again. */
const WORTH_TIDYING = 0.1

/** How full it stays once steps had to go, so that does not happen again with the next stroke. */
const ROOM = 0.75

/** Calls `visit` with each text in `value`, plain data as undo steps hold it. */
function eachText(value: unknown, visit: (text: string) => void): void {
  if (typeof value === 'string') visit(value)
  if (typeof value !== 'object' || value === null || ArrayBuffer.isView(value)) return
  if (value instanceof Map) {
    for (const [key, item] of value) {
      eachText(key, visit)
      eachText(item, visit)
    }
    return
  }
  const items: Iterable<unknown> = value instanceof Set ? value : Object.values(value)
  for (const item of items) eachText(item, visit)
}

/** The painted states an undo step names, on either side. */
function namesIn(step: EditorUndoStep, names: Set<string>): void {
  for (const change of step.changes) {
    if (change.kind !== 'document') continue
    const { created, deleted, updated } = change.change
    eachText([created, deleted, updated], (text) => {
      for (const [name] of text.matchAll(/px-[0-9a-f]{32}/g)) names.add(name)
    })
  }
}

/** One painted step: it took its layer's picture from `before` to `after`. */
export interface PaintedStep {
  nodeId: string
  before: string
  after: string
  /** The pictures it is made from that the step changed too, each from one state to the next. */
  parts: readonly (readonly [from: string, to: string])[]
  /** Whether it only painted. Any other step is one to go back to, and never dropped. */
  isPainting: boolean
}

/** A painted step with the name it is undone and dropped by. */
export type NamedStep = PaintedStep & { id: string }

/** A change as it is once `step` is left out, or null when nothing is left of it. */
function rewritten(
  change: UndoChange,
  layers: ReadonlySet<string>,
  step: PaintedStep
): UndoChange | null {
  if (change.kind !== 'document') return change
  const layer = (stored: StoredLayer) =>
    layers.has(stored.id) ? { ...stored, ...renamedPictures(stored, step) } : stored
  const updated = change.change.updated.flatMap((update): LayerUpdate[] => {
    if (!layers.has(update.id) || !update.fields) return [update]
    const before = { ...update.fields.before, ...renamedPictures(update.fields.before, step) }
    const after = { ...update.fields.after, ...renamedPictures(update.fields.after, step) }
    const fields = isEqual(before, after) ? null : { ...update.fields, before, after }
    return fields || update.source || update.fig ? [{ ...update, fields }] : []
  })
  const next: DocumentChange = {
    ...change.change,
    created: change.change.created.map(layer),
    deleted: change.change.deleted.map(layer),
    updated
  }
  return { ...change, change: next }
}

/**
 * The fields of a layer that name pictures, with those `step` painted on as it left them. An
 * original keeps its own name in plugin data. What the picture was made from is renamed only beside
 * that picture: another one may be made from the same.
 */
function renamedPictures(
  { fills, pluginData }: Partial<StoredLayer>,
  { before, after, parts }: PaintedStep
): Partial<StoredLayer> {
  const next: Partial<StoredLayer> = {}
  if (fills) next.fills = renamed(fills, before, after)
  if (!pluginData || !before.startsWith('px-')) return next
  const isShown = pluginData.some(({ value }) => value.includes(before))
  next.pluginData = renamed(pluginData, before, after)
  for (const [from, to] of isShown ? parts : []) {
    next.pluginData = renamed(next.pluginData, from, to)
  }
  return next
}

/**
 * Keeps the pixels undo holds within bounds: first states nothing names any more go, then those
 * far from the present leave memory for the journal. The oldest painted steps leave the history
 * only when there is no journal, or when that is full itself. Steps that changed the design never
 * do.
 */
export class PictureLimit {
  /** The painted steps, by the id of their undo step. */
  readonly painted = new Map<string, PaintedStep>()
  limits = defaultLimits()
  private makingRoom = false

  constructor(
    private readonly graph: SceneGraph,
    private readonly undo: EditorUndoManager,
    private readonly store: PictureStore,
    private readonly inUse: () => readonly string[],
    private readonly used: () => Set<string>,
    private readonly letGo: (state: PictureState) => void,
    private readonly onDropped: () => void
  ) {}

  /** Whether painted states take more memory than they may. */
  get isOver(): boolean {
    return this.store.bytes > this.limits.memory
  }

  private isFull(journal: JournalKeeper | null): journal is JournalKeeper {
    return journal !== null && journal.size > this.limits.journal
  }

  /** Makes room when there is too little. `journal` is null when nothing can be kept there. */
  check(journal: JournalKeeper | null): void {
    if ((!this.isOver && !this.isFull(journal)) || this.undo.isReplaying) return
    this.collect()
    if (this.isOver) this.spill(journal)
    // What the journal still lacks leaves memory once it is written; then this is asked again.
    if (this.isOver && journal) this.askFor(journal)
    else if (this.isOver) this.dropSteps(() => this.isOver)
    if (this.isFull(journal) && !this.makingRoom) {
      this.makingRoom = true
      void this.makeRoom(journal).finally(() => {
        this.makingRoom = false
      })
    }
  }

  /**
   * Brings a full journal below its limit. Much of it may be states nothing goes back to any more,
   * so those are left out first, and steps go only when that is not enough.
   */
  private async makeRoom(journal: JournalKeeper): Promise<void> {
    const { journal: limit } = this.limits
    if (journal.grown > limit * WORTH_TIDYING) await journal.tidy()
    if (!this.isFull(journal)) return
    let dropped = false
    while (journal.usable && journal.size > limit * ROOM) {
      const painted = this.undo.stacks.undo.filter((step) => this.isDroppable(step)).length
      // About as many as are too much, as steps take about the same.
      let left = Math.ceil(painted * (1 - (limit * ROOM) / journal.size))
      if (this.undo.isReplaying || !this.dropSteps(() => left-- > 0, dropped)) return
      dropped = true
      // oxlint-disable-next-line no-await-in-loop -- its size tells whether more must go
      await journal.tidy()
    }
  }

  /** The states named by the document, the history, or the open session, and those in work. */
  private named(): Set<string> {
    const names = this.used()
    const { undo, redo } = this.undo.stacks
    for (const step of [...undo, ...redo]) namesIn(step, names)
    for (const name of [...this.inUse(), ...this.store.reservedNames]) names.add(name)
    // A finished picture can be made again only while there is what it is made from.
    const parts = Array.from(names, (name) => this.store.get(name)?.making?.from ?? [])
    for (const name of parts.flat()) names.add(name)
    return names
  }

  /** Forgets states nothing names, as those a new stroke after undo left behind. */
  collect(): void {
    const names = this.named()
    for (const state of this.store.states.values()) {
      if (names.has(state.name)) continue
      if (this.store.has(state.name)) this.forget(state)
      // An original can be read from its file again.
      else {
        this.letGo(state)
        this.store.spill(state)
      }
    }
  }

  private forget(state: PictureState): void {
    this.letGo(state)
    this.store.forget(state)
  }

  /** The states in memory that nothing shows now, farthest from the present first. */
  private farthestFirst(): PictureState[] {
    const { undo, redo } = this.undo.stacks
    const steps = (list: readonly EditorUndoStep[]) =>
      list.flatMap((step) => this.painted.get(step.id) ?? [])
    const back = steps(undo).toReversed()
    const forth = steps(redo).toReversed()
    const distance = new Map<string, number>()
    const note = (name: string, far: number) => {
      distance.set(name, Math.min(far, distance.get(name) ?? Number.POSITIVE_INFINITY))
    }
    back.forEach((step, i) => {
      for (const name of [step.before, ...step.parts.map(([from]) => from)]) note(name, i + 1)
    })
    forth.forEach((step, i) => {
      for (const name of [step.after, ...step.parts.map(([, to]) => to)]) note(name, i + 1)
    })
    for (const name of [...this.inUse(), ...this.store.reservedNames]) note(name, 0)
    for (const name of this.used()) note(name, 0)
    const far = (state: PictureState) => distance.get(state.name) ?? Number.POSITIVE_INFINITY
    // Those that can be made again go before all others.
    const rank = (state: PictureState) => (state.making ? 0 : 1)
    return [...this.store.states.values()]
      .filter((state) => state.grid && far(state) > 0)
      .sort((a, b) => rank(a) - rank(b) || far(b) - far(a))
  }

  private canReturn(state: PictureState, journal: JournalKeeper | null): boolean {
    if (!this.store.has(state.name)) return this.graph.images.has(state.name)
    if (journal?.has(state.name)) return true
    return state.making?.from.every((name) => this.isThere(name, journal)) ?? false
  }

  private isThere(name: string, journal: JournalKeeper | null): boolean {
    const state = this.store.get(name)
    if (!state) return this.graph.images.has(name)
    return state.grid !== null || this.canReturn(state, journal)
  }

  private spill(journal: JournalKeeper | null): void {
    for (const state of this.farthestFirst()) {
      if (!this.isOver) return
      if (!this.canReturn(state, journal)) continue
      this.letGo(state)
      this.store.spill(state)
    }
  }

  /** Has the journal write the states it lacks, as those of pictures no layer was painted on. */
  private askFor(journal: JournalKeeper): void {
    for (const { name, making } of this.farthestFirst()) {
      // One made from others comes back from those.
      for (const kept of making?.from ?? [name]) if (this.store.has(kept)) journal.hold(kept)
    }
  }

  private isDroppable({ id }: EditorUndoStep): boolean {
    return this.painted.get(id)?.isPainting ?? false
  }

  /** Drops the oldest painted steps while there is too much, and says so. Whether any went. */
  private dropSteps(tooMuch: () => boolean, isTold = false): boolean {
    let dropped = false
    while (tooMuch()) {
      const painted = this.undo.stacks.undo.filter((step) => this.isDroppable(step))
      if (painted.length <= NEAREST) break
      this.drop(painted[0])
      this.collect()
      dropped = true
    }
    if (dropped && !isTold) this.onDropped()
    return dropped
  }

  /**
   * Takes one step out: the steps before it then show the picture as it left it, so undoing them
   * changes only the design. Undo goes back to that picture at the earliest.
   */
  private drop(step: EditorUndoStep): void {
    const painted = this.painted.get(step.id)
    this.painted.delete(step.id)
    if (!painted) return
    const { before, after } = painted
    const layers = layersMoved(step, before, after)
    let reached = false
    this.undo.rewriteSteps((candidate) => {
      if (reached) return candidate
      reached = candidate.id === step.id
      const changes = candidate.changes.flatMap(
        (change) => rewritten(change, layers, painted) ?? []
      )
      if (!reached) return { ...candidate, changes }
      const design = changes.filter((change) => !isPaintingOnly(change))
      return design.length > 0 ? { ...candidate, changes } : null
    })
    for (const older of this.painted.values()) {
      if (older.nodeId !== painted.nodeId) continue
      if (older.after !== before) continue
      older.after = after
      older.parts = older.parts.map(([from, to]) => {
        return [from, painted.parts.find(([was]) => was === to)?.[1] ?? to]
      })
    }
  }
}

/** The layers whose picture a step took from `before` to `after`, copies in instances included. */
function layersMoved(step: EditorUndoStep, before: string, after: string): Set<string> {
  const layers = new Set<string>()
  const names = (fields: Partial<StoredLayer> | undefined, name: string) =>
    fields?.fills?.some((fill) => fill.imageHash === name) ?? false
  for (const change of step.changes) {
    if (change.kind !== 'document') continue
    for (const { id, fields } of change.change.updated) {
      if (names(fields?.before, before) && names(fields?.after, after)) layers.add(id)
    }
  }
  return layers
}

/** Whether a dropped step's change holds nothing more: what is left only notes the original. */
function isPaintingOnly(change: UndoChange): boolean {
  if (change.kind === 'picture-selection') return true
  if (change.kind !== 'document') return false
  const { created, deleted, updated, children, variables, collections, settings } = change.change
  if (created.length + deleted.length + variables.length + collections.length > 0) return false
  if (settings || children.before.length + children.after.length > 0) return false
  return updated.every(({ fields, source, fig }) => {
    if (source || fig) return false
    const keys = [...Object.keys(fields?.before ?? {}), ...Object.keys(fields?.after ?? {})]
    if (!fields) return true
    return (
      keys.every((key) => key === 'pluginData' || key === 'fills') &&
      isEqual(fields.before.fills, fields.after.fills)
    )
  })
}
