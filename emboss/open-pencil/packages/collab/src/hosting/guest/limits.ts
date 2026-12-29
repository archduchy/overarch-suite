import {
  entryId,
  type DocumentRecords,
  type EntryRecord,
  type ThreadRecord
} from '#collab/document/sync'
import type { EditLimits } from '#collab/limits'
import { OVERRIDES_FIELD, readOverrides } from '#collab/node/overrides'
import type { LocalEdit } from '#collab/shared-tree/sync'
import { isEqual, omitBy, pickBy } from 'es-toolkit'
import type * as Y from 'yjs'

import type { CommentReply, SceneGraph, SceneNode } from '@open-pencil/scene-graph'
import { computeImageHash } from '@open-pencil/scene-graph/images'
import { createDefaultNode } from '@open-pencil/scene-graph/node-defaults'
import { stillFrameImages } from '@open-pencil/scene-graph/paints'
import {
  OPEN_PENCIL_PLUGIN_DATA,
  readAllPluginData,
  withAllPluginData
} from '@open-pencil/scene-graph/plugin-data'
import { mapActionList, type PrototypeInteraction } from '@open-pencil/scene-graph/prototype'
import { layerMediaHashes } from '@open-pencil/scene-graph/transfer'

import { createFileTargets, withoutDangling, type FileTargets } from '../gate/dangling'
import { heldLayers, type HeldLayers } from '../gate/held'
import { findImageFault } from '../gate/images'
import { COUNTED_ON } from '../gate/kinds'
import { createReachCheck, holdsHarmlessLinks } from '../gate/links'
import { isGuarded, NOT_OVERRIDDEN } from '../gate/rules'
import {
  fitsVariable,
  keptWithinFile,
  withoutNulls,
  withoutOddNumbers,
  type FileValues
} from '../gate/storable'
import { AUTHORED } from '../gate/threads'
import { isPlainData, LAYER_FIELDS } from '../gate/values'
import { takeOutTooLarge, type GuestRoomLeft } from './size'

/** What a guest's own app takes back out of an edit, as the host would refuse the whole of it. */
export type HeldBack =
  | 'links'
  | 'pictures'
  | 'last-page'
  | 'comments'
  | 'libraries'
  /** New layers or pictures that the board has no room for. */
  | 'too-large'

export interface GuestEditLimitsOptions {
  /** The name the guest goes by, which its comments carry. */
  author: () => string
  /** What a save of the board can hold, as this app writes files. */
  file: FileValues
  /** The room this guest has left on the board; without it, all goes to the host to judge. */
  room?: GuestRoomLeft
  /** Told once for each edit something was taken out of. */
  onHeldBack: (what: ReadonlySet<HeldBack>) => void
}

type ReachCheck = ReturnType<typeof createReachCheck>
type LinkFields = Pick<
  SceneNode,
  'interactions' | 'pluginData' | 'source' | 'styleRuns' | 'symbolLinks'
>

/** `held` is what the document has in the field, which others may have put there. */
type Narrow<T> = (value: T, passes: (part: T) => boolean, held: unknown) => T

/** Whether the host takes a field's value for its shape, whatever it reaches. */
const isShaped = (field: string, value: unknown, held: unknown) =>
  isPlainData(value) && LAYER_FIELDS.get(field)?.(value, held) === null

/**
 * An interaction as the document has it, for a changed one that an older app or another one made
 * in a shape no guest may write: the change is given up rather than what was there.
 */
function heldInteraction(
  interaction: PrototypeInteraction,
  held: unknown
): PrototypeInteraction | undefined {
  if (isShaped('interactions', [interaction], held) || !Array.isArray(held)) return undefined
  const before = held.find((other: Partial<PrototypeInteraction>) => other.id === interaction.id)
  return before && structuredClone(before)
}

/** How each field that can hold a link or an address leaves out the parts a guest may not add. */
const NARROW: { readonly [K in keyof LinkFields]: Narrow<LinkFields[K]> } = {
  // Inside a conditional only the action itself goes; one that still may not stay goes whole.
  interactions: (value, passes, held) =>
    value
      .map((interaction) => {
        if (passes([interaction])) return interaction
        const before = heldInteraction(interaction, held)
        if (before) return before
        const actions = mapActionList(interaction.actions, (action) =>
          passes([{ ...interaction, actions: [action] }]) ? action : { type: 'NONE' as const }
        )
        return { ...interaction, actions }
      })
      .filter((interaction) => passes([interaction])),
  pluginData: (value, passes) => value.filter((entry) => passes([entry])),
  source: (value, passes) => {
    const holds = (fig: Partial<SceneNode['source']['fig']>) =>
      passes({ ...value, fig: fig as SceneNode['source']['fig'] })
    const { fig } = value
    const allowed = (records: unknown[]) =>
      records.filter((record) => holds({ symbolOverrides: [record] }))
    return {
      ...value,
      fig: {
        ...fig,
        rawNodeFields: pickBy(fig.rawNodeFields, (field) => holds({ rawNodeFields: { field } })),
        symbolOverrides: allowed(fig.symbolOverrides),
        componentPropAssignments: allowed(fig.componentPropAssignments),
        hiddenSlotAssignments: allowed(fig.hiddenSlotAssignments),
        derivedSymbolData: allowed(fig.derivedSymbolData)
      }
    }
  },
  styleRuns: (value, passes) =>
    value.map((run) =>
      passes([run]) ? run : { ...run, style: { ...run.style, hyperlink: null } }
    ),
  symbolLinks: (value, passes) => value.filter((link) => passes([link]))
}

/** The parts of a field that a guest may write; the same value when all are. */
function allowedLinks<K extends keyof LinkFields>(
  field: K,
  value: LinkFields[K],
  held: unknown,
  reach: ReachCheck
): LinkFields[K] {
  const passes = (part: LinkFields[K]) =>
    holdsHarmlessLinks(field, part) &&
    reach.allows(field, part, held) &&
    (field !== 'interactions' || isShaped(field, part, held))
  return passes(value) ? value : NARROW[field](value, passes, held)
}

const LINK_FIELDS = ['interactions', 'pluginData', 'source', 'styleRuns', 'symbolLinks'] as const
const isLinkField = (field: string): field is keyof LinkFields =>
  LINK_FIELDS.some((candidate) => candidate === field)

/** Outlines and shapes, which hold many numbers and no text a person or a file gave. */
const DRAWN_FIELDS: ReadonlySet<string> = new Set([
  'vectorNetwork',
  'fillGeometry',
  'strokeGeometry',
  'derivedTextGlyphs'
])

/** What a save of the board can hold: its values, and what the data kept of a file may name. */
interface FileLimits {
  readonly file: FileValues
  readonly targets: FileTargets
}

/**
 * A field's value as the host takes it: a list without the items of a wrong shape, and else what
 * the document holds or, where it holds nothing, `usual`.
 */
function shapedValue(field: string, value: unknown, held: unknown, usual: unknown): unknown {
  // A changed interaction may be given up for the one that was there, which is told by itself.
  if (value === undefined || field === 'type' || field === 'interactions') return value
  if (!LAYER_FIELDS.has(field) || isShaped(field, value, held)) return value
  if (Array.isArray(value)) {
    const kept = value.filter((item: unknown) => isShaped(field, [item], held))
    if (isShaped(field, kept, held)) return kept
  }
  return held === undefined ? usual : structuredClone(held)
}

/** A field's value with only what the host's file can hold, or the value itself. */
function storableValue(
  field: string,
  value: unknown,
  held: unknown,
  { file, targets }: FileLimits
): unknown {
  if (DRAWN_FIELDS.has(field)) return value
  const readable = withoutNulls(value)
  if (field !== 'source' || !readable || isEqual(readable, held)) return readable
  const source = withoutOddNumbers(readable as SceneNode['source'])
  return withoutDangling(keptWithinFile(source, held, file), held, targets)
}

/** The fields of a layer that hold what no file can keep, each as one can. */
function storableChanges(
  node: SceneNode,
  held: Y.Map<unknown> | undefined,
  limits: FileLimits
): Partial<SceneNode> {
  const changes: Record<string, unknown> = {}
  let usual: SceneNode | undefined
  for (const field of LAYER_FIELDS.keys()) {
    const value: unknown = Reflect.get(node, field)
    const before = held?.get(field)
    let storable = storableValue(field, value, before, limits)
    if (!isShaped(field, storable, before)) {
      usual ??= createDefaultNode(() => node.id, node.type)
      storable = shapedValue(field, storable, before, Reflect.get(usual, field))
    }
    if (storable !== value) changes[field] = storable
  }
  return changes
}

/** An instance's overrides without what a guest may not add; the same state when all may stay. */
function allowedOverrides(
  state: SceneNode['instanceOverrides'],
  held: SceneNode['instanceOverrides'],
  reach: ReachCheck,
  limits: FileLimits
): SceneNode['instanceOverrides'] {
  const left = { out: false }
  const readable = (name: string) => {
    const kept = withoutNulls(name)
    if (kept !== name) left.out = true
    return kept
  }
  const allowed = (fields: ReadonlyMap<string, unknown>, before?: ReadonlyMap<string, unknown>) => {
    // Files of older apps can name some that nobody reads.
    const read = Array.from(fields).filter(
      ([field, value]) => !NOT_OVERRIDDEN.has(field) || isEqual(value, before?.get(field))
    )
    if (read.length < fields.size) left.out = true
    return new Map(
      read.map(([name, value]) => {
        const now = before?.get(name)
        const field = now === undefined ? readable(name) : name
        const storable = shapedValue(field, storableValue(field, value, now, limits), now, null)
        if (storable !== value) left.out = true
        if (!isLinkField(field) || !storable) return [field, storable]
        const kept = allowedLinks(field, storable as never, before?.get(field), reach)
        if (kept !== storable) left.out = true
        return [field, kept]
      })
    )
  }
  const self = allowed(state.self, held.self)
  const layers = new Map(
    Array.from(state.layers, ([path, fields]) => {
      const before = held.layers.get(path)
      return [before ? path : readable(path), allowed(fields, before)]
    })
  )
  return left.out ? { ...state, self, layers } : state
}

/**
 * Whether a picture is a still frame the app drew for a shader or mesh gradient of the layer, under
 * a name of its own. A board only takes pictures named by what is in them. Everyone who opens the
 * board draws the frame from the layer, so only the frame is left out.
 */
const isOwnFrame = (node: SceneNode, name: string, bytes: Uint8Array) =>
  stillFrameImages(node).has(name) && computeImageHash(bytes) !== name

/** The pictures a layer would bring that may not come along; `found` gets why. */
function refusedPictures(
  node: SceneNode,
  { graph, ydoc }: { graph: SceneGraph; ydoc: Y.Doc },
  tooLarge: ReadonlySet<string>,
  found: Set<HeldBack>
): ReadonlySet<string> {
  const held = ydoc.getMap('images')
  const refused = new Set<string>()
  for (const name of layerMediaHashes(node)) {
    const bytes = held.has(name) ? undefined : graph.images.get(name)
    if (bytes === undefined || isOwnFrame(node, name, bytes)) continue
    if (tooLarge.has(name)) found.add('too-large')
    else if (findImageFault(name, bytes) === null) continue
    else found.add('pictures')
    refused.add(name)
  }
  return refused
}

/** The layer's paints without the pictures named here. */
function withoutPictures(node: SceneNode, names: ReadonlySet<string>): Partial<SceneNode> {
  const keep = (paint: SceneNode['fills'][number]) =>
    ![
      'imageHash' in paint ? paint.imageHash : undefined,
      'videoHash' in paint ? paint.videoHash : undefined,
      'animatedImageHash' in paint ? paint.animatedImageHash : undefined
    ].some((name) => typeof name === 'string' && names.has(name))
  const changes = {
    fills: node.fills.filter(keep),
    strokes: node.strokes.filter(keep),
    textDecorationFills: node.textDecorationFills.filter(keep)
  }
  return pickBy(changes, (value, field) => value.length !== node[field].length)
}

/** The layer's own data without the untouched pictures named here, which its cut-outs came from. */
function withoutOriginals(
  pluginData: SceneNode['pluginData'],
  names: ReadonlySet<string>
): Pick<SceneNode, 'pluginData'> | null {
  const { pictureOriginal } = OPEN_PENCIL_PLUGIN_DATA
  const entries = readAllPluginData(pluginData, pictureOriginal)
  const kept = entries.filter(({ original }) => !names.has(original))
  return kept.length === entries.length
    ? null
    : { pluginData: withAllPluginData(pluginData, pictureOriginal, kept) }
}

/** Whether a layer is left out of what is drawn that was not, and may not be. */
const hidesALayer = (
  { type, internalOnly, sharedStyleType }: SceneNode,
  held: Y.Map<unknown> | undefined,
  known: HeldLayers
) =>
  internalOnly &&
  held?.get('internalOnly') !== true &&
  !known.mayHide({ type, style: sharedStyleType })

/** The IDs each copy of a board was changed under here: it keeps its undo steps as it reloads. */
const changedAs = new WeakMap<SceneGraph, Set<number>>()
function idsOfCopy(graph: SceneGraph, clientId: number): ReadonlySet<number> {
  const ids = changedAs.get(graph) ?? new Set()
  changedAs.set(graph, ids.add(clientId))
  return ids
}

/**
 * The type a layer goes back to where an old step undone would make something else of what someone
 * has turned into a component since, which instances may show by now.
 */
function keptType(
  { id, type }: SceneNode,
  held: Y.Map<unknown> | undefined,
  known: HeldLayers,
  ownIds: ReadonlySet<number>
): Partial<SceneNode> {
  const now = held?.get('type')
  if (now === undefined || now === type || !COUNTED_ON.has(now)) return {}
  const by = known.typedBy(id)
  if (by !== undefined && ownIds.has(by)) return {}
  // A copy that is new here has no older steps to undo, and only the host knows who that was.
  const cameWithBoard = known.typedSince(id, 0)[Symbol.iterator]().next().done === true
  return ownIds.size === 1 && cameWithBoard ? {} : { type: now as SceneNode['type'] }
}

/** Takes the deletion of every page out of an edit, as a document always has one. */
function keepsAPage(edit: LocalEdit, graph: SceneGraph, ydoc: Y.Doc): boolean {
  if (edit.deleted.size === 0 || graph.getPages().length > 0) return true
  const layers = ydoc.getMap<Y.Map<unknown>>('nodes')
  for (const id of edit.deleted)
    if (layers.get(id)?.get('type') === 'CANVAS') edit.deleted.delete(id)
  return false
}

/** What a guest may write into a thread: its own words, and answers to anyone's. */
function allowedThread(
  now: ThreadRecord,
  held: ThreadRecord | undefined,
  author: string
): ThreadRecord {
  const theirs = held && held.author !== author ? held : null
  const mine = theirs ? omitBy(now, (_, field) => AUTHORED.has(field)) : now
  const kept = theirs ? pickBy(theirs, (_, field) => AUTHORED.has(field)) : { author }
  const replies: Record<string, CommentReply> = {}
  for (const [id, reply] of Object.entries(held?.replies ?? {})) {
    if (reply.author !== author || !Object.hasOwn(now.replies, id)) replies[id] = reply
  }
  for (const [id, reply] of Object.entries(now.replies)) {
    replies[id] ??= { ...reply, author }
  }
  return { ...mine, ...kept, replies } as ThreadRecord
}

/** Whether a thread differs by more than the name an agent's new comment is signed with. */
function isTakenBack(now: ThreadRecord, allowed: ThreadRecord, held?: ThreadRecord): boolean {
  if (!held) return false
  const { replies: before, ...fields } = now
  const { replies: after, ...allowedFields } = allowed
  if (!isEqual(fields, allowedFields)) return true
  return Object.entries(held.replies).some(([id]) => !isEqual(before[id], after[id]))
}

/**
 * Keeps a guest's copy of a board to what its host takes: the host refuses an edit as a whole, and
 * the guest's board then loads again, so what a guest may not add leaves its document first. It
 * judges links, shaders, and pictures as the host's gate does (`gate/rules.ts`).
 */
export function createGuestEditLimits({
  author,
  file,
  room,
  onHeldBack
}: GuestEditLimitsOptions): EditLimits {
  return {
    tidyEdit(edit, { graph, ydoc }) {
      const found = new Set<HeldBack>()
      const tooLarge = takeOutTooLarge(edit, { graph, ydoc }, room)
      if (tooLarge.layers) found.add('too-large')
      const reach = createReachCheck(ydoc)
      const layers = ydoc.getMap<Y.Map<unknown>>('nodes')
      const ids = new Set([...edit.changed, ...edit.placed])
      const targets = createFileTargets(ydoc, function* () {
        for (const id of ids) {
          const node = graph.getNode(id)
          if (!node) continue
          const isInstance = node.type === 'INSTANCE'
          for (const field of ['source', 'componentPropertyDefinitions'] as const)
            yield { field, value: node[field], isInstance }
        }
      })
      const limits: FileLimits = { file, targets }
      const known = heldLayers(ydoc)
      const ownIds = idsOfCopy(graph, ydoc.clientID)
      if (!keepsAPage(edit, graph, ydoc)) found.add('last-page')
      for (const id of edit.deleted) reach.remember(id)
      for (const id of ids) {
        const node = graph.getNode(id)
        if (!node) continue
        const storable = storableChanges(node, layers.get(id), limits)
        const changes: Partial<SceneNode> = {}
        for (const field of LINK_FIELDS) {
          // The document's own data travels apart from its layer.
          if (id === graph.rootId && field === 'pluginData') continue
          const value = storable[field] ?? node[field]
          const allowed = allowedLinks(field, value as never, layers.get(id)?.get(field), reach)
          if (allowed !== value) Object.assign(changes, { [field]: allowed })
        }
        const instanceOverrides = allowedOverrides(
          node.instanceOverrides,
          readOverrides(layers.get(id)?.get(OVERRIDES_FIELD)),
          reach,
          limits
        )
        if (instanceOverrides !== node.instanceOverrides)
          changes.instanceOverrides = instanceOverrides
        if (Object.keys(changes).length > 0) found.add('links')
        const refused = refusedPictures(node, { graph, ydoc }, tooLarge.pictures, found)
        if (refused.size > 0) {
          const { pluginData } = { ...node, ...storable, ...changes }
          Object.assign(
            changes,
            withoutPictures(node, refused),
            withoutOriginals(pluginData, refused)
          )
        }
        reach.remember(id)
        const type = keptType(node, layers.get(id), known, ownIds)
        const tidied = { ...storable, ...changes, ...type }
        if (hidesALayer({ ...node, ...tidied }, layers.get(id), known)) tidied.internalOnly = false
        if (Object.keys(tidied).length > 0) graph.updateNode(id, tidied)
      }
      if (found.size > 0) onHeldBack(found)
    },

    bringsPicture: (node, name, bytes) => !isOwnFrame(node, name, bytes),

    tidyVariables(graph, sent) {
      for (const [id, variable] of graph.variables) {
        const before = sent.variables.get(id)
        if (isEqual(before, variable)) continue
        const { valuesByMode, ...fields } = withoutNulls(variable)
        const values = pickBy(
          Object.fromEntries(
            Object.entries(valuesByMode).map(([mode, value]) => {
              const held = before?.valuesByMode[mode]
              const fits = isEqual(value, held) || fitsVariable(value, variable.type, file)
              return [mode, fits ? value : held]
            })
          ),
          (value) => value !== undefined
        )
        const tidied = { ...fields, valuesByMode: values }
        if (isEqual(tidied, variable)) continue
        graph.willChangeVariable(id)
        Object.assign(variable, tidied)
      }
      for (const [id, collection] of graph.variableCollections) {
        if (isEqual(sent.variableCollections.get(id), collection)) continue
        const tidied = withoutNulls(collection)
        if (tidied === collection) continue
        graph.willChangeCollection(id)
        Object.assign(collection, tidied)
      }
    },

    tidyDocument(now, held) {
      const found = new Set<HeldBack>()
      const name = author()
      const threads = new Map<string, ThreadRecord>()
      for (const [id, thread] of now.threads) {
        const before = held.threads.get(id)
        const allowed = allowedThread(thread, before, name)
        if (isTakenBack(thread, allowed, before)) found.add('comments')
        threads.set(id, allowed)
      }
      for (const [id, thread] of held.threads) {
        if (threads.has(id) || thread.author === name) continue
        threads.set(id, thread)
        found.add('comments')
      }
      const entries = new Map<string, EntryRecord>()
      for (const [id, entry] of now.entries) {
        if (isGuarded(entry)) continue
        if (isEqual(entry, held.entries.get(id))) entries.set(id, entry)
        else {
          const readable = withoutNulls(entry)
          entries.set(readable === entry ? id : entryId(readable.pluginId, readable.key), readable)
        }
      }
      for (const [id, entry] of held.entries) if (isGuarded(entry)) entries.set(id, entry)
      const { libraries } = held
      if (!isEqual(now.libraries, libraries)) found.add('libraries')
      const allowed: DocumentRecords = { entries, threads, libraries }
      if (isEqual(allowed, now)) return null
      if (found.size > 0) onHeldBack(found)
      return allowed
    }
  }
}
