import { addValue, COPIES, noCost, plainLength } from '#collab/hosting/size/cost'
import { isPlainObject } from 'es-toolkit/predicate'
import * as Y from 'yjs'

import {
  INSTANCE_SYNC_FIELDS,
  instanceFieldOwner,
  instanceFieldSpec
} from '@open-pencil/scene-graph/instances'

/** What a value takes at most that every plain layer has some of, which counts with the layer. */
const PLAIN_BYTES = 256
/** Weights are counted in steps, so that few changes of a value change them. */
const STEP = 1024
/** Outlines of letters that come to less than this count as nothing. */
const FEW_OUTLINES = 4096

const steps = (bytes: number) => Math.ceil(bytes / STEP) * STEP
const weights = new WeakMap<object, number>()

function weighObject(value: object): number {
  let weight = weights.get(value)
  if (weight === undefined) {
    const cost = noCost()
    addValue(cost, value)
    weight = cost.bytes <= PLAIN_BYTES ? 0 : steps(cost.bytes)
    weights.set(value, weight)
  }
  return weight
}

export const weighCharacters = (length: number) => {
  const bytes = length * 2 * COPIES
  return bytes <= PLAIN_BYTES ? 0 : steps(bytes)
}

/** What a value of a layer takes beyond the ordinary, in the document and in the editor. */
export function weigh(value: unknown): number {
  if (typeof value === 'string') return weighCharacters(plainLength(value))
  if (value instanceof Y.Text) return weighCharacters(value.length)
  // Anything else is a number or a switch, or holds things of its own.
  const isPlain = Array.isArray(value) || value instanceof Uint8Array || isPlainObject(value)
  return isPlain ? weighObject(value as object) : 0
}

/** The outlines the letters of a text name, each as often as it is drawn; none for other layers. */
export interface Outlines {
  readonly bytes: number
  /** Those the document does not hold. */
  readonly unknown: readonly string[]
}
const NO_OUTLINES: Outlines = { bytes: 0, unknown: [] }

/**
 * What the outlines take that a text's letters name: the document holds each once, and the
 * editor has a copy for every letter.
 */
export function weighOutlines(
  letters: unknown,
  sizeOf: (outline: string) => number | undefined
): Outlines {
  if (!Array.isArray(letters)) return NO_OUTLINES
  let bytes = 0
  const unknown = new Set<string>()
  for (const letter of letters as unknown[]) {
    if (typeof letter !== 'object' || letter === null) continue
    const outline: unknown = Reflect.get(letter, 'outline')
    if (typeof outline !== 'string') continue
    const size = sizeOf(outline)
    if (size === undefined) unknown.add(outline)
    else bytes += size
  }
  if (bytes === 0 && unknown.size === 0) return NO_OUTLINES
  return { bytes: bytes <= FEW_OUTLINES ? 0 : steps(bytes), unknown: Array.from(unknown) }
}

/** Fields that are a layer's own, or of the document's making, which no copy of it has. */
const NEVER_COPIED: ReadonlySet<string> = new Set([
  'id',
  'type',
  'parents',
  'orderKey',
  'page',
  'source',
  'status',
  'deletedFrom',
  'annotations',
  'annotationCategories',
  'measurements',
  'instanceOverrides',
  'componentId'
])
export const isCopied = (field: string) => !NEVER_COPIED.has(field)

/** What an instance takes from its component together with its bindings. */
const WITH_BINDINGS = 'variableBindingScales'

/** Whether an instance itself takes a field from its component, as the layers in it do. */
export function isOnRoot(field: string): boolean {
  if (field === WITH_BINDINGS) return true
  const spec = instanceFieldSpec(field)
  if (!spec) return false
  return spec.role === 'followed' ? spec.root === true : !spec.copiesOnly
}

/** What the outlines of a layer go by among the weights of its fields. */
export const OUTLINES = 'outlines'
/** What goes with a text's characters: a text that differs has none of its component's. */
const WITH_TEXT = ['derivedTextGlyphs', OUTLINES]

const kept = new Map<string, string[]>()
for (const field of INSTANCE_SYNC_FIELDS) {
  const owner = instanceFieldOwner(field)
  if (owner) kept.set(owner, [...(kept.get(owner) ?? []), field])
}
kept.set('text', [...(kept.get('text') ?? []), ...WITH_TEXT])

/** The fields a copy keeps as they are where its instance overrides one. */
export const keptWith = (field: string): readonly string[] => kept.get(field) ?? []
