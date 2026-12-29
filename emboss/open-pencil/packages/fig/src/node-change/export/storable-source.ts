import { isEqual } from 'es-toolkit/predicate'

import { ByteBuffer, encodeWritable, type RuntimeCodec } from '@open-pencil/kiwi/schema-runtime'
import type { FigmaSourcePayload, SourceMetadata } from '@open-pencil/scene-graph'
import { isMemoryShortage } from '@open-pencil/std/errors'
import { isRecord } from '@open-pencil/std/records'

import { FigBlobTable } from '../blobs'
import { materializeFigmaPayload, preserveFigmaPayloadBlobs, WHOLE_FIGMA_PAYLOAD } from '../payload'

type RecordFields = Readonly<Record<string, unknown>>

/**
 * `fields` of a record with only what `codec` can write of them, or `fields` itself where it can
 * write them all. What is left has the shape a record read from a file has.
 */
function storableFields(codec: RuntimeCodec, fields: RecordFields): RecordFields {
  const blobs = new FigBlobTable()
  const leftOut: string[] = []
  const bytes = encodeWritable(
    codec,
    'NodeChange',
    materializeFigmaPayload(fields, blobs, WHOLE_FIGMA_PAYLOAD),
    (field) => leftOut.push(field)
  )
  if (leftOut.length === 0) return fields
  const { schema } = codec
  const read = schema.decode(schema.definition('NodeChange'), new ByteBuffer(bytes))
  return preserveFigmaPayloadBlobs(read, blobs.blobs) as RecordFields
}

/** One saved value as `field` of a record, or undefined where the record cannot hold it. */
function storableField(codec: RuntimeCodec, field: string, value: unknown): unknown {
  if (value === undefined) return undefined
  try {
    const kept = storableFields(codec, { [field]: value })[field]
    // Item by item, so the ones that can be written stay as they are.
    if (kept === value || !Array.isArray(value) || value.length < 2) return kept
  } catch (error) {
    if (isMemoryShortage(error)) throw error
    // One too odd to be turned into a record at all.
    if (!Array.isArray(value) || value.length < 2) return undefined
  }
  return value.flatMap((item) => {
    const kept = storableField(codec, field, [item])
    return Array.isArray(kept) ? kept : []
  })
}

const VARIABLE_MAPS: ReadonlySet<string> = new Set([
  'variableConsumptionMap',
  'parameterConsumptionMap'
])

/** A map of variable uses with the entries a save can go through, which it does before writing. */
function readableMap(map: unknown): unknown {
  if (!isRecord(map)) return undefined
  const { entries } = map
  if (entries === undefined || entries === null) return map
  if (!Array.isArray(entries)) return undefined
  return entries.every(isRecord) ? map : { ...map, entries: entries.filter(isRecord) }
}

/** Whether every field can be written as it is, which one pass tells of nearly every layer. */
function canWriteAll(codec: RuntimeCodec, raw: RecordFields): boolean {
  for (const field of VARIABLE_MAPS) {
    if (raw[field] !== undefined && readableMap(raw[field]) !== raw[field]) return false
  }
  try {
    return storableFields(codec, raw) === raw
  } catch (error) {
    if (isMemoryShortage(error)) throw error
    return false
  }
}

function storableRawFields(codec: RuntimeCodec, raw: unknown): Record<string, unknown> {
  if (!isRecord(raw)) return {}
  if (canWriteAll(codec, raw)) return raw
  // Field by field, so a bad one costs the others nothing.
  return Object.fromEntries(
    Object.entries(raw).flatMap(([field, value]): [string, unknown][] => {
      if (value === undefined) return [[field, value]]
      const kept = storableField(
        codec,
        field,
        VARIABLE_MAPS.has(field) ? readableMap(value) : value
      )
      return kept === undefined ? [] : [[field, kept]]
    })
  )
}

function storableList(codec: RuntimeCodec, field: string, value: unknown): unknown[] {
  const kept = Array.isArray(value) ? storableField(codec, field, value) : undefined
  return Array.isArray(kept) ? kept : []
}

function storableOverrides(codec: RuntimeCodec, value: unknown): unknown[] {
  const kept = Array.isArray(value)
    ? storableField(codec, 'symbolData', { symbolOverrides: value })
    : undefined
  return isRecord(kept) && Array.isArray(kept.symbolOverrides) ? kept.symbolOverrides : []
}

/** A size or transform, whose numbers go together. */
function storableNumbers<T extends object>(value: unknown, keys: readonly (keyof T & string)[]) {
  if (!isRecord(value)) return null
  return keys.every((key) => Number.isFinite(value[key])) ? (value as T) : null
}

const SIZE_KEYS = ['x', 'y'] as const
const TRANSFORM_KEYS = ['m00', 'm01', 'm02', 'm10', 'm11', 'm12'] as const

const numberOrNull = (value: unknown) =>
  typeof value === 'number' && Number.isFinite(value) ? value : null
const textOrNull = (value: unknown) => (typeof value === 'string' ? value : null)

function storablePayload(codec: RuntimeCodec, value: unknown): FigmaSourcePayload {
  const fig = isRecord(value) ? value : {}
  return {
    rawSize: storableNumbers<NonNullable<FigmaSourcePayload['rawSize']>>(fig.rawSize, SIZE_KEYS),
    rawTransform: storableNumbers<NonNullable<FigmaSourcePayload['rawTransform']>>(
      fig.rawTransform,
      TRANSFORM_KEYS
    ),
    rawNodeFields: storableRawFields(codec, fig.rawNodeFields),
    layout: isRecord(fig.layout) ? fig.layout : null,
    symbolOverrides: storableOverrides(codec, fig.symbolOverrides),
    componentPropAssignments: storableList(
      codec,
      'componentPropAssignments',
      fig.componentPropAssignments
    ),
    hiddenSlotAssignments: storableList(
      codec,
      'componentPropAssignments',
      fig.hiddenSlotAssignments
    ),
    derivedSymbolData: storableList(codec, 'derivedSymbolData', fig.derivedSymbolData),
    derivedSymbolDataLayoutVersion: numberOrNull(fig.derivedSymbolDataLayoutVersion),
    uniformScaleFactor: numberOrNull(fig.uniformScaleFactor)
  }
}

/**
 * What a layer keeps of its file with only what a save in `codec`'s schema can write, or `source`
 * itself where that is all of it. A collaborator's edit or a program can leave values there that
 * no file holds, and a save turns the kept values back into records, which would fail on them.
 */
export function storableSource(source: SourceMetadata, codec: RuntimeCodec): SourceMetadata {
  const saved: unknown = source
  const held = isRecord(saved) ? saved : {}
  const editedFields = Array.isArray(held.editedFields) ? held.editedFields : []
  const storable: SourceMetadata = {
    format: held.format === 'fig' ? 'fig' : null,
    id: textOrNull(held.id),
    orderKey: textOrNull(held.orderKey),
    editedFields: editedFields.filter((field) => typeof field === 'string'),
    fig: storablePayload(codec, held.fig)
  }
  return isEqual(storable, source) ? source : storable
}
