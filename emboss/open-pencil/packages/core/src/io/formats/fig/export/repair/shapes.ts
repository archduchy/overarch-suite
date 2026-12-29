import { isPlainObject } from 'es-toolkit/predicate'

import type { SceneNode } from '@open-pencil/scene-graph'
import { createDefaultNode } from '@open-pencil/scene-graph/node-defaults'
import { isRecord, type UnknownRecord } from '@open-pencil/std/records'

/** What a layer is, and where it is, which `repairStructure` sees to. */
const PLACE_FIELDS: ReadonlySet<string> = new Set(['id', 'type', 'parentId', 'childIds'])

/** The lists whose items are no records. */
const PLAIN_LISTS: Readonly<Record<string, 'string' | 'number'>> = {
  deletedFrom: 'string',
  dashPattern: 'number'
}

const TEXT_FIELDS = [
  'fillStyleId',
  'strokeStyleId',
  'textStyleId',
  'effectStyleId',
  'gridStyleId',
  'sharedStyleType',
  'styleOrderKey',
  'fontStyle',
  'textLanguage',
  'componentId',
  'componentKey',
  'sourceLibraryKey',
  'publishId',
  'overrideKey',
  'sharedSymbolVersion',
  'publishedVersion',
  'libraryLayerId',
  'status',
  'booleanOperation'
] as const satisfies readonly (keyof SceneNode)[]

const NUMBER_FIELDS = [
  'textDecorationThickness',
  'textUnderlineOffset',
  'maxLines',
  'minWidth',
  'maxWidth',
  'minHeight',
  'maxHeight',
  'derivedTextHeight'
] as const satisfies readonly (keyof SceneNode)[]

const RECORD_FIELDS = [
  'derivedLayout',
  'lineHeight',
  'arcData',
  'targetAspectRatio',
  'relativeWidth',
  'relativeHeight',
  'connectorStart',
  'connectorEnd',
  'connectorLabelPosition',
  'gridPosition',
  'slide',
  'animation',
  'flowStart',
  'prototypeDevice',
  'prototypeBackground',
  'overlaySettings',
  'timeline',
  'librarySource',
  'textPathBox'
] as const satisfies readonly (keyof SceneNode)[]

/** What the fields that are empty on a new layer are like when they hold something. */
const FILLED: Readonly<Record<string, unknown>> = {
  ...Object.fromEntries(TEXT_FIELDS.map((field) => [field, ''])),
  ...Object.fromEntries(NUMBER_FIELDS.map((field) => [field, 0])),
  ...Object.fromEntries(RECORD_FIELDS.map((field) => [field, {}])),
  connectorCurveHandles: [],
  derivedTextGlyphs: [],
  vectorNetwork: { vertices: [], segments: [], regions: [] }
}

/** The fields that are filled on a new layer and may be null, which says something of its own. */
const NULLABLE: ReadonlySet<string> = new Set(['counterAxisSpacing'] satisfies (keyof SceneNode)[])

function hasShapeOf(value: unknown, usual: unknown): boolean {
  // One that may be empty, such as a file's own, says nothing about what fills it.
  if (usual === null || usual === undefined) return true
  if (Array.isArray(usual)) return Array.isArray(value)
  if (usual instanceof Map) return value instanceof Map
  if (typeof usual === 'object') return isRecord(value)
  return typeof value === typeof usual
}

/** `value` with whatever has not the kind of value `usual` has there replaced by that. */
export function shapedLike(value: unknown, usual: unknown): unknown {
  if (!hasShapeOf(value, usual)) return usual
  if (!isPlainObject(usual) || !isRecord(value)) return value
  const wrong = Object.entries(usual).filter(
    ([key, part]) => shapedLike(value[key], part) !== value[key]
  )
  if (wrong.length === 0) return value
  return {
    ...value,
    ...Object.fromEntries(wrong.map(([key, part]) => [key, shapedLike(value[key], part)]))
  }
}

/** How deep actions inside actions are looked at, past what any reader follows. */
const MAX_DEPTH = 32

const NO_ACTIONS: readonly unknown[] = []

/** Actions, and the ones their blocks hold, without those that are none. */
function shapedActions(actions: unknown, depth = 0): unknown {
  if (!Array.isArray(actions) || depth > MAX_DEPTH) return NO_ACTIONS
  const shaped = actions.filter(isRecord).map((action) => {
    if (action.type !== 'CONDITIONAL') return action
    return shapedPart(action, 'blocks', (blocks) =>
      shapedList(blocks, (block) =>
        isRecord(block)
          ? shapedPart(block, 'actions', (inner) => shapedActions(inner, depth + 1))
          : null
      )
    )
  })
  return isSameList(shaped, actions) ? actions : shaped
}

const isSameList = (left: readonly unknown[], right: readonly unknown[]) =>
  left.length === right.length && left.every((item, index) => item === right[index])

/** `value` with its `field` as `shape` gives it, or itself where that changes nothing. */
function shapedPart(value: UnknownRecord, field: string, shape: (part: unknown) => unknown) {
  const part = shape(value[field])
  return part === value[field] ? value : { ...value, [field]: part }
}

/** A list with each item as `shape` gives it, without those it gives null for. */
function shapedList(value: unknown, shape: (item: unknown) => unknown): unknown {
  if (!Array.isArray(value)) return []
  const shaped = value.map(shape).filter((item) => item !== null)
  return isSameList(shaped, value) ? value : shaped
}

/** The lists whose items hold what is followed from layer to layer; an item that cannot be goes. */
const LINKING_ITEMS: Readonly<Record<string, (item: unknown) => unknown>> = {
  styleRuns: (run) =>
    isRecord(run) && isRecord(run.style) && isNumber(run.start) && isNumber(run.length)
      ? run
      : null,
  interactions: (interaction) =>
    isRecord(interaction) && isRecord(interaction.trigger)
      ? shapedPart(interaction, 'actions', shapedActions)
      : null
}

const isNumber = (value: unknown) => typeof value === 'number'

function shapedItems(field: string, value: unknown): unknown {
  if (!Array.isArray(value)) return value
  if (Object.hasOwn(LINKING_ITEMS, field)) return shapedList(value, LINKING_ITEMS[field])
  const kind = Object.hasOwn(PLAIN_LISTS, field) ? PLAIN_LISTS[field] : null
  const fits = (item: unknown) => (kind ? typeof item === kind : typeof item === 'object' && !!item)
  return value.every(fits) ? value : value.filter(fits)
}

function shapedValue(field: string, value: unknown, byDefault: unknown): unknown {
  if (value === null && NULLABLE.has(field)) return value
  if (byDefault !== null && byDefault !== undefined) return shapedLike(value, byDefault)
  if (value === null || value === undefined) return value
  return hasShapeOf(value, FILLED[field]) ? shapedLike(value, FILLED[field]) : byDefault
}

/** The fields of `node` that hold another kind of value than a layer has there, as it has them. */
export function misshapenFields(node: SceneNode): Partial<SceneNode> {
  const type: unknown = node.type
  const usual = Object.entries(
    createDefaultNode(() => node.id, typeof type === 'string' ? node.type : 'FRAME')
  )
  return Object.fromEntries(
    usual.flatMap(([field, byDefault]) => {
      if (PLACE_FIELDS.has(field)) return []
      const value: unknown = node[field as keyof SceneNode]
      const shaped = shapedItems(field, shapedValue(field, value, byDefault))
      return shaped === value ? [] : [[field, shaped]]
    })
  )
}
