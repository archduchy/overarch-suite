import {
  ByteBuffer,
  encodeWritable,
  type OnLeftOut,
  type RuntimeCodec,
  type RuntimeMessage
} from '@open-pencil/kiwi/schema-runtime'

/** A value of the document that a save could not keep: what held it, by name, and the field. */
export interface FigLeftOutValue {
  name: string
  field: string
}

/** Takes each value a save leaves out, as it does. */
export type NoteLeftOut = (value: FigLeftOutValue) => void

/** Takes what a save or part of one left out, told once it is written, and only if there was any. */
export type OnFigLeftOut = (values: readonly FigLeftOutValue[]) => void

/**
 * The fields without which a record or a blob is none: the layer would be gone from the document,
 * and every blob index after a missing blob would lead to another's bytes.
 */
const VITAL_FIELDS: ReadonlySet<string> = new Set(['guid', 'parentIndex', 'type', 'bytes'])

/** What a person knows a record by: its name, or what it is where it has none. */
function recordName({ name, type }: RuntimeMessage): string {
  if (typeof name === 'string' && name) return name
  return typeof type === 'string' ? type : ''
}

/**
 * Notes the values a write leaves out in `leftOut`, the records being `depth` messages down.
 * Throws where a whole record, a blob, or a list of them would go: such a file misses layers or
 * does not open, so none is better than that one.
 */
function keepRecordsWhole(leftOut: FigLeftOutValue[], depth: number): OnLeftOut {
  return (field, within) => {
    if (within.length <= depth || (within.length === depth + 1 && VITAL_FIELDS.has(field)))
      throw new Error(`The document cannot be saved whole: its ${field} cannot be written`)
    leftOut.push({ name: recordName(within[depth]), field })
  }
}

/** A `Message` in `codec`'s schema with every record and blob; what they hold beside may be left out. */
export function encodeWholeMessage(
  codec: RuntimeCodec,
  message: unknown,
  leftOut: FigLeftOutValue[]
): Uint8Array {
  return encodeWritable(codec, 'Message', message, keepRecordsWhole(leftOut, 1))
}

/** One record or blob, as `encodeWholeMessage` writes those of a message. */
export function encodeWholeRecord(
  codec: RuntimeCodec,
  type: string,
  record: unknown,
  leftOut: FigLeftOutValue[]
): Uint8Array {
  return encodeWritable(codec, type, record, keepRecordsWhole(leftOut, 0))
}

/**
 * Throws unless `data`, a message just written, is closed and says it holds `records` records. It
 * reads up to the list of them and no further, so it costs a save nothing.
 */
export function assertRecordCount(codec: RuntimeCodec, data: Uint8Array, records: number): void {
  const { schema } = codec
  const fields = schema.definition('Message').byId
  const bb = new ByteBuffer(data)
  let field = fields[bb.readVarUint()]
  while (field && field.name !== 'nodeChanges') {
    schema.skip(field, bb)
    field = fields[bb.readVarUint()]
  }
  const written = field ? bb.readVarUint() : 0
  if (written !== records || data.at(-1) !== 0)
    throw new Error(`The save wrote ${written} records instead of ${records}`)
}
