import { readCounter, readRoot } from '#collab/shared-tree/fields'
import { sha1 } from '@noble/hashes/legacy.js'
import { bytesToHex } from '@noble/hashes/utils.js'
import { isEqual, isPlainObject } from 'es-toolkit/predicate'
import * as v from 'valibot'
import type * as Y from 'yjs'

import type { NodeType, SourceMetadata } from '@open-pencil/scene-graph'
import { colorProfileSchema } from '@open-pencil/scene-graph/color'
import {
  isPluginDataEntry,
  OPEN_PENCIL_PLUGIN_DATA as OWN_DATA,
  OPEN_PENCIL_PLUGIN_ID
} from '@open-pencil/scene-graph/plugin-data'

import { createFileTargets, namesOthers, sourcesIn, withoutDangling } from './dangling'
import { itemOf } from './edited'
import { heldLayers } from './held'
import { findImageFault } from './images'
import { createKindRules } from './kinds'
import type { Person } from './knowledge'
import { createReachCheck, holdsHarmlessLinks, mayReach, overriddenField } from './links'
import { collectionRule, fitTheirTypes, rememberMisfits, variableRule } from './records'
import {
  isContainer,
  isMap,
  isSame,
  never,
  pathOf,
  unless,
  UNSTORABLE,
  WRONG_PLACE,
  WRONG_VALUE,
  type Rule
} from './rule'
import { holdsNull, keptWithinFile, type FileValues } from './storable'
import { createThreadRule } from './threads'
import { NewContainer, type Removal, type Write } from './update'
import { isLayerId, isPlainData, isSafeName, LAYER_FIELDS } from './values'

const MAX_ROOM_NAME_LENGTH = 256
/**
 * How far one edit may move the clock that orders moves of layers. It counts single moves, and
 * one near the largest exact number would leave no room for anyone's next.
 */
const MAX_CLOCK_STEP = 1_000_000
const GLYPH_KEY_LENGTH = 20
const DANGLING = 'It holds data of a file that belongs to nothing here'
/** What an instance never changes of a layer it shows; whoever reads one skips these. */
export const NOT_OVERRIDDEN: ReadonlySet<string> = new Set(['type', 'childIds', 'parentId'])
const PRINTABLE = /^[\x20-\x7e]{1,4096}$/
const LAYER_TYPES: Readonly<Record<NodeType, true>> = {
  CANVAS: true,
  FRAME: true,
  RECTANGLE: true,
  ROUNDED_RECTANGLE: true,
  ELLIPSE: true,
  TEXT: true,
  LINE: true,
  STAR: true,
  POLYGON: true,
  VECTOR: true,
  BOOLEAN_OPERATION: true,
  GROUP: true,
  SECTION: true,
  COMPONENT: true,
  COMPONENT_SET: true,
  INSTANCE: true,
  CONNECTOR: true,
  SHAPE_WITH_TEXT: true,
  STICKY: true,
  SLICE: true,
  SLIDE: true,
  SLIDE_ROW: true,
  SLIDE_GRID: true,
  SPEC: true,
  CODE_COMPONENT: true
}
const PAGE: NodeType = 'CANVAS'

const kindSchema = v.picklist(['design', 'board', 'slides'])

/** What OpenPencil keeps about a document that a guest's own tools set, among all it keeps. */
const SHARED_BOOKKEEPING = [OWN_DATA.statuses, OWN_DATA.thumbnail, OWN_DATA.lintIgnores]
const GUARDED_ENTRIES = Object.values(OWN_DATA).filter(
  (field) => field.role === 'bookkeeping' && !SHARED_BOOKKEEPING.some((other) => other === field)
)

export interface RuleOptions {
  readonly ydoc: Y.Doc
  readonly clientId: number
  readonly person: Person
  /** The name the guest goes by on the board. */
  readonly author: string
  readonly file: FileValues
  readonly writes: readonly Write[]
  readonly removals: readonly Removal[]
}

/** The rules for one edit, by the part of the document they are for. */
function createRules({ ydoc, clientId, person, author, file, writes, removals }: RuleOptions) {
  const held = heldLayers(ydoc)
  const reach = createReachCheck(ydoc)
  const root = readRoot(ydoc.getMap('meta'))
  const kinds = createKindRules({ held, person, writes, removals })
  const { isPage } = kinds
  function* namedInFile() {
    for (const write of writes) {
      const { key: field, value } = write
      const [part, id, ...rest] = pathOf(write)
      const says = field === 'source' || field === 'componentPropertyDefinitions'
      if (part === 'nodes' && says && id !== undefined && rest.length === 0 && write.lasts())
        yield { field, value, isInstance: kinds.isInstance(id) }
    }
  }
  const targets = createFileTargets(ydoc, namedInFile, person.knows)

  const clockLimit = (readCounter(ydoc.getMap('meta').get('clock')) ?? 0) + MAX_CLOCK_STEP
  const isMoveCounter = (value: unknown) => (readCounter(value) ?? Infinity) <= clockLimit

  function writeLayerField(change: Write, id: string): string | null {
    const { key, value, now } = change
    switch (key) {
      case 'id':
        return unless(value === id)
      case 'type':
        if (typeof value !== 'string') return WRONG_VALUE
        if (!Object.hasOwn(LAYER_TYPES, value) && value !== now) return WRONG_VALUE
        // What is a page stays one, and nothing becomes one.
        return unless(now === undefined || (now === PAGE) === (value === PAGE), WRONG_PLACE)
      case 'parents':
        return unless(isMap(value) && now === undefined, WRONG_PLACE)
      case 'instanceOverrides': {
        // Two people may each make the one an instance lacks.
        const isFirst = now === undefined || !person.knows(itemOf(held, id, key))
        return unless(isMap(value) && isFirst, WRONG_PLACE)
      }
      case 'orderKey':
        return unless(typeof value === 'string' && PRINTABLE.test(value))
      case 'page':
        return unless(typeof value === 'string' && isSafeName(value))
      case 'specSource':
        return unless(value instanceof NewContainer && value.shape === 'text')
    }
    return checkField(id, key, value, now)
  }

  function checkField(id: string, field: string, value: unknown, now: unknown): string | null {
    if (isContainer(value) || !isPlainData(value)) return WRONG_VALUE
    const check = LAYER_FIELDS.get(field)
    if (!check) return 'It sets something a layer does not have'
    if (value === undefined) return null
    const wrong = check(value, now)
    if (wrong) return wrong
    if (holdsNull(value)) return UNSTORABLE
    if (field === 'source' && !isEqual(value, now) && !held.past.hadSource(id, value)) {
      const source = value as SourceMetadata
      if (keptWithinFile(source, now, file) !== source) return UNSTORABLE
      if (withoutDangling(source, now, targets) !== source) return DANGLING
    }
    if (!holdsHarmlessLinks(field, value)) return 'It holds a link that could run something'
    return unless(reach.allows(field, value, now), 'It would have the app open or load an address')
  }

  /** An override names one field of a layer, or one entry of a field that holds several. */
  function writeOverride({ key, value, now }: Write, id: string): string | null {
    if (now === undefined && holdsNull(key)) return UNSTORABLE
    if (!isPlainData(value) || !isPlainObject(value) || typeof value.defined !== 'boolean') {
      return WRONG_VALUE
    }
    const field = overriddenField(key)
    const before = isPlainObject(now) ? now.value : undefined
    if (NOT_OVERRIDDEN.has(field) && !isEqual(value, now)) return WRONG_PLACE
    if (value.value === undefined || value.value === null) return null
    if (holdsNull(value.value)) return UNSTORABLE
    if (field.includes('/')) return unless(typeof value.value === 'string')
    return LAYER_FIELDS.has(field)
      ? checkField(id, field, value.value, before)
      : unless(isSafeName(field) && typeof value.value !== 'object')
  }

  const layerRule: Rule = {
    write(change, path) {
      const { key, value } = change
      const [id, field] = path
      if (id === undefined) {
        // One that was here before may come back under any name it had.
        const isName = ydoc.getMap('nodes')._map.has(key) ? isSafeName(key) : isLayerId(key)
        return unless(isMap(value) && isName && key !== root)
      }
      // The document's own layer keeps its place, and keeps its data in a part of its own.
      if (
        id === root &&
        ['parents', 'orderKey', 'page', 'type', 'pluginData'].includes(field ?? key)
      ) {
        return WRONG_PLACE
      }
      if (field === undefined) return writeLayerField(change, id)
      if (field === 'instanceOverrides') return writeOverride(change, id)
      if (field !== 'parents' || !isMoveCounter(value)) return WRONG_VALUE
      // Pages are under the document, everything else is under a page or a layer.
      return unless(isSafeName(key) && isPage(id) === (key === root), WRONG_PLACE)
    },
    remove({ key }, path) {
      const [id, field] = path
      if (id === undefined) return unless(key !== root, WRONG_PLACE)
      if (id === root && field === undefined && key !== 'annotationCategories') {
        return unless(LAYER_FIELDS.has(key) && key !== 'id' && key !== 'type', WRONG_PLACE)
      }
      if (field === 'parents') return unless(id !== root, WRONG_PLACE)
      if (field !== undefined) return null
      return unless(!['id', 'type', 'parents', 'orderKey'].includes(key), WRONG_PLACE)
    }
  }

  const images: Rule = {
    write({ key, value, now }, path) {
      if (path.length > 0 || !(value instanceof Uint8Array)) return WRONG_VALUE
      if (now instanceof Uint8Array && !isEqual(now, value)) return 'It replaces a picture'
      return findImageFault(key, value)
    },
    remove: never
  }

  const glyphs: Rule = {
    write({ key, value }, path) {
      if (path.length > 0 || !(value instanceof Uint8Array)) return WRONG_VALUE
      const digest = bytesToHex(sha1(value)).slice(0, GLYPH_KEY_LENGTH)
      return unless(digest === key, 'It holds a letter under a wrong name')
    },
    remove: never
  }

  const meta: Rule = {
    write(change) {
      const { key, value } = change
      if (key === 'clock') return unless(isMoveCounter(value))
      if (key === 'name') {
        const fine = typeof value === 'string' && value.length > 0
        if (!fine || value.length > MAX_ROOM_NAME_LENGTH) return WRONG_VALUE
        return unless(isSame(change) || !holdsNull(value), UNSTORABLE)
      }
      return unless(isSame(change), WRONG_PLACE)
    },
    remove: never
  }

  const settings: Rule = {
    write({ key, value }) {
      if (key === 'colorSpace')
        return unless(value === undefined || v.is(colorProfileSchema, value))
      if (key === 'documentKind') return unless(value === undefined || v.is(kindSchema, value))
      return WRONG_PLACE
    },
    remove: never
  }

  /** The document's own plugin data: one record for each plugin and key. */
  const entries: Rule = {
    write(change, path) {
      const { key, value } = change
      const name = readEntryName(path[0] ?? key)
      if (!name) return WRONG_VALUE
      if (isGuarded(name)) return unless(isSame(change), WRONG_PLACE)
      if ((holdsNull(name) || holdsNull(value)) && !isSame(change)) return UNSTORABLE
      if (path.length === 0) return unless(isMap(value))
      if (path.length > 1) return WRONG_VALUE
      if (key === 'pluginId') return unless(value === name.pluginId)
      if (key === 'key') return unless(value === name.key)
      return unless(key === 'values' && v.is(v.array(v.string()), value))
    },
    remove({ key }, path) {
      const name = readEntryName(path[0] ?? key)
      return unless(name !== null && !isGuarded(name) && path.length === 0, WRONG_PLACE)
    }
  }

  const edits: Rule = {
    write: ({ key, value }) =>
      unless(key === String(clientId) && readCounter(value) !== undefined, WRONG_PLACE),
    remove: never
  }
  const pages: Rule = {
    write: ({ key, value }) => unless(value === true && isSafeName(key)),
    remove: never
  }

  const rules: Readonly<Record<string, Rule>> = {
    nodes: layerRule,
    images,
    glyphs,
    meta,
    documentSettings: settings,
    variables: variableRule,
    collections: collectionRule,
    documentEntries: entries,
    commentThreads: createThreadRule(ydoc, author),
    edits,
    pages
  }

  /** Keeps what the data of a file said in the layers an edit changes, as an undo has it again. */
  function rememberSources() {
    const ids = new Set<string>()
    for (const change of [...writes, ...removals]) {
      const [part, id = change.key, field = change.key] = pathOf(change)
      const isAll = pathOf(change).length === 1
      if (part === 'nodes' && (isAll || field === 'source' || field === 'instanceOverrides'))
        ids.add(id)
    }
    for (const id of ids) {
      const layer = held.get(id)
      if (!layer) continue
      for (const source of sourcesIn(layer))
        if (namesOthers(source)) held.past.addSource(id, source)
    }
  }

  return {
    rules,
    kinds,
    variables: { ydoc, file, person, past: held.past },
    /** Keeps what of the document an edit changes that may come back, once it is taken. */
    remember() {
      kinds.remember()
      rememberSources()
      for (const id of reachingLayers([...writes, ...removals])) reach.remember(id)
    }
  }
}

/** The parts of the document guests can change. */
export const GUEST_ROOTS: ReadonlySet<string> = new Set([
  'nodes',
  'images',
  'glyphs',
  'meta',
  'documentSettings',
  'variables',
  'collections',
  'documentEntries',
  'commentThreads',
  'edits',
  'pages'
])

/** Fields without which a new record cannot be read. */
const REQUIRED: Readonly<Record<string, readonly string[]>> = {
  nodes: ['id', 'type', 'parents'],
  commentThreads: ['id', 'author'],
  documentEntries: ['pluginId', 'key', 'values']
}

/** The layers whose addresses an edit may have changed. */
function reachingLayers(changes: readonly (Write | Removal)[]): Set<string> {
  const ids = new Set<string>()
  for (const { place, key } of changes) {
    const [part, id = key, field = key] = place.path
    if (part === 'nodes' && (place.path.length === 1 || mayReach(field))) ids.add(id)
  }
  return ids
}

/** The first new record without what it needs to be read, told as a fault. */
function findUnreadable(writes: readonly Write[]): string | null {
  const setIn = new Map<string, Set<string>>()
  for (const { place, key } of writes) {
    let keys = setIn.get(place.id)
    if (!keys) setIn.set(place.id, (keys = new Set()))
    keys.add(key)
  }
  for (const { place, value } of writes) {
    const required = place.path.length === 1 && Object.hasOwn(REQUIRED, place.path[0])
    if (!required || !(value instanceof NewContainer)) continue
    const keys = setIn.get(value.id)
    if (!REQUIRED[place.path[0]].every((key) => keys?.has(key))) return 'It leaves out what it adds'
  }
  return null
}

/** Says what keeps the document from taking an edit, or null when it may. */
export function findFault(
  options: RuleOptions & {
    texts: readonly { path: readonly string[] }[]
  },
  /** Has the last word on an edit without fault, before anything is kept of it. */
  check?: () => void
): string | null {
  const { writes, removals, texts } = options
  const { rules, kinds, variables, ...taken } = createRules(options)
  for (const change of writes) {
    const [part, ...path] = change.place.path
    const wrong = rules[part].write(change, path)
    if (wrong) return wrong
  }
  const unreadable = findUnreadable(writes)
  if (unreadable) return unreadable
  if (!fitTheirTypes(variables, writes)) return 'It gives a variable a value of another type'
  for (const change of removals) {
    const [part, ...path] = change.place.path
    const wrong = rules[part].remove(change, path)
    if (wrong) return wrong
  }
  if (
    texts.some(({ path }) => path.length !== 3 || path[0] !== 'nodes' || path[2] !== 'specSource')
  ) {
    return WRONG_PLACE
  }
  const wrongKind = kinds.findFault()
  if (wrongKind) return wrongKind
  check?.()
  taken.remember()
  rememberMisfits(variables, [...writes, ...removals])
  return null
}

function readEntryName(id: string): { pluginId: string; key: string } | null {
  let parsed: unknown
  try {
    parsed = JSON.parse(id)
  } catch {
    return null
  }
  const [pluginId, key, ...rest] = Array.isArray(parsed) ? (parsed as unknown[]) : []
  if (typeof pluginId !== 'string' || typeof key !== 'string' || rest.length > 0) return null
  return { pluginId, key }
}

/** Whether document data is the host's own bookkeeping, which guests leave as it is. */
export const isGuarded = ({ pluginId, key }: { pluginId: string; key: string }) =>
  pluginId === OPEN_PENCIL_PLUGIN_ID &&
  GUARDED_ENTRIES.some((field) => isPluginDataEntry({ pluginId, key, value: '' }, field))
