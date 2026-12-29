import { overriddenAt } from '#collab/node/overrides'
import { isPlainObject } from 'es-toolkit/predicate'

import { parseInstanceLayerId } from '@open-pencil/scene-graph/instances'
import { overriddenAssignmentId } from '@open-pencil/scene-graph/instances/overrides'

import { overriddenField, overrideValue } from '../links'
import { isCopied, isOnRoot, OUTLINES, weigh, weighCharacters, weighOutlines } from './weight'

const SHOWN_FIELD = 'componentId'
/** The field with characters that many can type in at once. */
export const TYPED_FIELD = 'specSource'
const ASSIGNED_FIELD = 'componentPropertyAssignments'
const REFERENCES_FIELD = 'componentPropertyReferences'
const DEFINITIONS_FIELD = 'componentPropertyDefinitions'
const LETTERS_FIELD = 'derivedTextGlyphs'
const BINDINGS_FIELD = 'boundVariables'
/** The field a text's characters are in, and the binding by which a variable gives them. */
const TEXT_FIELD = 'text'
const NAME_FIELD = 'name'
const REFERENCE_KINDS: ReadonlyMap<unknown, string> = new Map([
  ['INSTANCE_SWAP', 'swap'],
  ['TEXT', 'text']
])

/**
 * Fields that change all the time and never say anything of what is shown: each is a layer's own, or a
 * number or a switch, which its copies hold in any case.
 */
const PLAIN_FIELDS: ReadonlySet<string> = new Set([
  'id',
  'orderKey',
  'page',
  'x',
  'y',
  'width',
  'height',
  'rotation',
  'opacity',
  'visible',
  'locked'
])
/** Whether a field of a layer can say what is shown, and how much that takes. */
export const matters = (field: string) => !PLAIN_FIELDS.has(field)
/** Whether an instance's override can. */
export const overrideMatters = (key: string) => matters(overriddenField(key))

/** What an instance changes of the layer at one path, and further in from there. */
export interface Changed {
  readonly inside: Map<string, Changed>
  /** The component shown there instead. */
  swap: string | null
  readonly assigned: Map<string, string[]>
  /** What the values take that it gives fields of the layer. */
  readonly values: Map<string, number>
}

/** What one layer says of what is shown. */
export interface Facts {
  readonly isInstance: boolean
  readonly shows: string | null
  /** The instance a copy in one goes by, or null for any other layer. */
  readonly owner: string | null
  readonly parents: ReadonlyMap<string, number>
  /** What its fields take that a copy of it has too, where that is more than for any layer. */
  readonly fields: ReadonlyMap<string, number>
  readonly weight: number
  /** The part of it that an instance of a component has itself. */
  readonly root: number
  /** Outlines its letters name that the document does not hold. */
  readonly unknown: readonly string[]
  /** The properties, by `swap:` or `text:` and their IDs, that say what the layer itself shows. */
  readonly references: readonly string[]
  /** The properties whose content it holds as a slot. */
  readonly slots: readonly string[]
  /** The properties a component, or a set of them, has. */
  readonly defines: readonly string[]
  /** The properties an instance gives a value of its own, slots included. */
  readonly assigns: readonly string[]
  /** What an instance changes; null for one that changes nothing. */
  readonly changed: Changed | null
  /** The variables that give a text its characters, here or in what an instance changes. */
  readonly binds: readonly string[]
  /**
   * What the host's app wrote of the characters a text and its name have, or is to write there
   * as a variable gives them.
   */
  readonly written: number
}

/** What a layer has in its fields, now or as an edit leaves it. */
export interface LayerSource {
  get(field: string): unknown
  fields(): Iterable<string>
  overrides(): Iterable<readonly [key: string, value: unknown]>
  /** Whether what a field holds is what the host's app wrote. */
  isHosts(field: string): boolean
  readonly parents: ReadonlyMap<string, number>
}

const isText = (value: unknown): value is string => typeof value === 'string'
const nothingChanged = (): Changed => ({
  inside: new Map(),
  swap: null,
  assigned: new Map(),
  values: new Map()
})

function assign(changed: Changed, property: string, value: unknown) {
  if (isText(value))
    changed.assigned.set(property, [...(changed.assigned.get(property) ?? []), value])
}

/** The variable an override binds a text's characters to, or null for any other override. */
function boundBy(field: string, value: unknown): string | null {
  const bound = field === BINDINGS_FIELD && isPlainObject(value) ? value[TEXT_FIELD] : value
  const isBinding = field === BINDINGS_FIELD || field === `${BINDINGS_FIELD}/${TEXT_FIELD}`
  return isBinding && isText(bound) && bound !== '' ? bound : null
}

/** Has what a variable gives a text count as an override of it, but for a text that has its own. */
function setGiven({ values }: Changed, bytes: number) {
  if (bytes === 0) return
  for (const field of [TEXT_FIELD, NAME_FIELD]) if (!values.has(field)) values.set(field, bytes)
}

/** What is changed of the layer at `path` inside an instance, kept from here on. */
function changedAt(root: Changed, path: readonly string[]): Changed {
  let at = root
  for (const step of path) {
    let next = at.inside.get(step)
    if (!next) at.inside.set(step, (next = nothingChanged()))
    at = next
  }
  return at
}

interface Read {
  readonly assigns: Set<string>
  readonly binds: Set<string>
}

function readChanged(
  source: LayerSource,
  { assigns, binds }: Read,
  weightOfVariable: ReadingOptions['weightOfVariable']
): Changed | null {
  const root = nothingChanged()
  const given: [Changed, number][] = []
  let isAny = false
  const own = source.get(ASSIGNED_FIELD)
  if (isPlainObject(own))
    for (const [property, value] of Object.entries(own)) {
      assign(root, property, value)
      assigns.add(property)
      isAny = true
    }
  for (const [key, entry] of source.overrides()) {
    const [place, value] = [overriddenAt(key), overrideValue(entry)]
    if (!place) continue
    const { field, path } = place
    const property = overriddenAssignmentId(field)
    const isSwap = field === SHOWN_FIELD && isText(value)
    // A number or a switch takes nothing, and neither did what it stands for.
    const isValue =
      field !== SHOWN_FIELD && !field.includes('/') && value !== undefined && mayBeHeavy(value)
    const variable = boundBy(field, value)
    if (property === undefined && !isSwap && !isValue && variable === null) continue
    const at = changedAt(root, path)
    if (property !== undefined) {
      assign(at, property, value)
      assigns.add(property)
    } else if (isSwap) at.swap = value
    else if (isValue) at.values.set(field, weigh(value))
    if (variable !== null) {
      binds.add(variable)
      given.push([at, weightOfVariable(variable)])
    }
    isAny = true
  }
  for (const [at, bytes] of given) setGiven(at, bytes)
  return isAny ? root : null
}
const mayBeHeavy = (value: unknown) => typeof value !== 'number' && typeof value !== 'boolean'

const idsIn = (listed: unknown): string[] =>
  (Array.isArray(listed) ? (listed as unknown[]) : [])
    .map((one) => (isPlainObject(one) ? one.id : null))
    .filter(isText)

export interface ReadingOptions {
  /** The bytes of an outline of letters, or undefined for one nobody has sent. */
  readonly sizeOfOutline: (outline: string) => number | undefined
  /** How many characters are typed into the layer's text beside those it holds. */
  readonly typed: number
  /** What the characters take that a variable gives, in the mode where it gives the most. */
  readonly weightOfVariable: (id: string) => number
}

/** What a layer leaves to properties: what it shows of them, and which slots it fills. */
function readReferences(source: LayerSource, isInstance: boolean) {
  const listed = source.get(REFERENCES_FIELD)
  const references = new Set<string>()
  const slots: string[] = []
  for (const reference of Array.isArray(listed) ? (listed as unknown[]) : []) {
    if (!isPlainObject(reference) || !isText(reference.propertyId)) continue
    const kind = REFERENCE_KINDS.get(reference.field)
    if (reference.field === 'SLOT_CONTENT') slots.push(reference.propertyId)
    // Only an instance shows a component, and only a text the characters it is given.
    else if (kind && (kind === 'swap') === isInstance)
      references.add(`${kind}:${reference.propertyId}`)
  }
  return { references: Array.from(references), slots }
}

/**
 * Has the fields of a text count with what a variable gives it: its characters and, for one that
 * goes by them, its name. Says which variable that is, and what the host's app writes of them.
 */
function addGiven(
  source: LayerSource,
  fields: Map<string, number>,
  { weightOfVariable }: ReadingOptions
): { readonly variable: string | null; readonly written: number } {
  if (source.get('type') !== 'TEXT') return { variable: null, written: 0 }
  const variable = boundBy(BINDINGS_FIELD, source.get(BINDINGS_FIELD))
  const given = variable === null ? 0 : weightOfVariable(variable)
  let written = 0
  for (const field of [TEXT_FIELD, NAME_FIELD]) {
    const gets = field === TEXT_FIELD || source.get('autoRename') !== false ? given : 0
    const held = fields.get(field) ?? 0
    if (gets > held) fields.set(field, gets)
    written += Math.max(gets, source.isHosts(field) ? held : 0)
  }
  return { variable, written }
}

export function readFacts(id: string, source: LayerSource, options: ReadingOptions): Facts {
  const { sizeOfOutline, typed, weightOfVariable } = options
  const isInstance = source.get('type') === 'INSTANCE'
  const shown = source.get(SHOWN_FIELD)
  const fields = new Map<string, number>()
  for (const field of source.fields()) {
    const weight = isCopied(field) ? weigh(source.get(field)) : 0
    if (weight > 0) fields.set(field, weight)
  }
  if (typed > 0) fields.set(TYPED_FIELD, (fields.get(TYPED_FIELD) ?? 0) + weighCharacters(typed))
  const { variable, written } = addGiven(source, fields, options)
  const outlines = weighOutlines(source.get(LETTERS_FIELD), sizeOfOutline)
  if (outlines.bytes > 0) fields.set(OUTLINES, outlines.bytes)
  let [weight, root] = [0, 0]
  for (const [field, bytes] of fields) {
    weight += bytes
    if (isOnRoot(field)) root += bytes
  }
  const assigns = new Set<string>()
  const binds = new Set(variable === null ? [] : [variable])
  const changed = isInstance ? readChanged(source, { assigns, binds }, weightOfVariable) : null
  return {
    isInstance,
    shows: isInstance && isText(shown) ? shown : null,
    owner: parseInstanceLayerId(id)?.owner ?? null,
    parents: source.parents,
    fields,
    weight,
    root,
    unknown: outlines.unknown,
    ...readReferences(source, isInstance),
    defines: isInstance ? [] : idsIn(source.get(DEFINITIONS_FIELD)),
    assigns: Array.from(assigns),
    changed,
    binds: Array.from(binds),
    written
  }
}

/** Every component that something an instance changes may have it show. */
export function* shownInstead(changed: Changed | null): Iterable<string> {
  const waiting = changed ? [changed] : []
  for (let at = waiting.pop(); at; at = waiting.pop()) {
    if (at.swap !== null) yield at.swap
    for (const values of at.assigned.values()) yield* values
    for (const next of at.inside.values()) waiting.push(next)
  }
}
