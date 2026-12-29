import type { GUID } from '@open-pencil/kiwi/fig'
import type { NodeChange } from '@open-pencil/kiwi/fig/codec'
import {
  buildFigKiwi,
  type FigDataCompressor,
  type FigFileKind
} from '@open-pencil/kiwi/fig/container'
import { guidToString } from '@open-pencil/kiwi/fig/guid'
import { ByteBuffer, compileSchema, type Schema } from '@open-pencil/kiwi/schema-runtime'
import { SceneGraph } from '@open-pencil/scene-graph'
import { allocateBytes } from '@open-pencil/std/arrays'

import { readFigArchiveParts, streamFigArchive, type FigImageEntry } from '../archive'
import { figWriteSchema } from '../archive/kiwi-schema'
import {
  assertRecordCount,
  encodeWholeRecord,
  type FigLeftOutValue,
  type OnFigLeftOut
} from '../archive/whole-records'
import { findDocumentRecord } from '../document/layer-records'
import { createResourceResolver, duplicateResourceIds } from '../document/resource-reference'
import {
  collectionModeIds,
  materializeVariableResources,
  variableCollectionId
} from '../document/variables'
import { mapBlobIndices } from '../node-change/blobs'
import { guidKey } from './entry'
import { mergeRecords, type FigRecordPatch } from './merge'
import { scanMessage } from './scan'

export {
  entryPathKey,
  type FigEntryListPatch,
  type FigEntryPatch,
  type FigRecordFieldPatch
} from './fields'
export { patchFigRecords, type FigRecordPatch } from './merge'
export {
  figArchiveComponentUsePages,
  figArchiveRecordPages,
  figComponentUsePages,
  figRecordPages
} from './pages'

/** Archive facts a patch is built against: where new blob indices and new GUIDs start. */
/** A variable or collection record the reader left out, with the collection it names as the reader finds it. */
export interface FigUnreadVariable {
  record: NodeChange
  /** Absent when the record names no collection the file holds. */
  collectionId?: string
}

export interface FigArchiveRecordInfo {
  /** Record identities on every page, including pages not materialized in the graph. */
  recordIds: string[]
  blobCount: number
  /** Above every local ID the archive uses with session 0 or 1, the sessions new GUIDs take. */
  nextLocalId: number
  imageHashes: string[]
  videoHashes: string[]
  /** The document record's GUID, as `session:local`. */
  documentId: string | null
  /**
   * Variable and collection records the reader leaves out of the document, such as one of a type
   * OpenPencil does not model or without a value; a save writes them back as they are.
   */
  unreadVariables: FigUnreadVariable[]
  /**
   * Styles, variables, and collections past the first of a library key and version, which the
   * document makes its own on opening (`duplicateResourceIds`). Remove in 0.19.
   */
  duplicateResources: string[]
  /**
   * The slot content frames the file keeps and the records below them, for a save that writes
   * an instance's slot assignment without the layers to show its content.
   */
  slotContent: FigSlotContent
}

/** Records kept apart from the archive, with the blobs they cite, which their indices number. */
export interface FigSlotContent {
  records: NodeChange[]
  blobs: Uint8Array[]
}

export interface FigPatchedArchiveInput {
  thumbnailPNG: Uint8Array
  metaJSON: string
  /** Images the archive does not hold yet. */
  images: FigImageEntry[]
  /** The zstd level the document data is written at; the archive is read whatever it used. */
  compressionLevel?: number
  /** A design file or a FigJam board; the archive's own kind when omitted. */
  kind?: FigFileKind
}

function isGuidLike(value: object): value is GUID {
  return (
    'sessionID' in value &&
    'localID' in value &&
    typeof value.sessionID === 'number' &&
    typeof value.localID === 'number'
  )
}

/** Every GUID an archive embeds, record identities and references alike. */
function highestLocalId(records: readonly NodeChange[]): number {
  let highest = 0
  const visit = (value: unknown): void => {
    if (!value || typeof value !== 'object' || ArrayBuffer.isView(value)) return
    if (Array.isArray(value)) {
      for (const item of value) visit(item)
      return
    }
    if (isGuidLike(value) && (value.sessionID === 0 || value.sessionID === 1))
      highest = Math.max(highest, value.localID)
    for (const item of Object.values(value)) visit(item)
  }
  visit(records)
  return highest
}

export function figArchiveRecordInfo(archive: {
  records: readonly NodeChange[]
  /** The variable and collection records, whole; `records` may hold only their headers. */
  resources: readonly NodeChange[]
  slotContent: readonly NodeChange[]
  blobs: readonly Uint8Array[]
  imageHashes: readonly string[]
  videoHashes?: readonly string[]
}): FigArchiveRecordInfo {
  return {
    recordIds: archive.records.flatMap((record) =>
      record.guid ? [guidToString(record.guid)] : []
    ),
    blobCount: archive.blobs.length,
    nextLocalId: highestLocalId(archive.records) + 1,
    imageHashes: [...archive.imageHashes],
    videoHashes: [...(archive.videoHashes ?? [])],
    documentId: guidKey(findDocumentRecord(archive.records)?.guid) ?? null,
    slotContent: withCitedBlobs(archive.slotContent, archive.blobs),
    unreadVariables: unreadVariables(archive.resources),
    duplicateResources: duplicateResourceIds(archive.records)
  }
}

/** Records with the archive blobs they cite, renumbered from 0 in the order they are cited. */
function withCitedBlobs(
  records: readonly NodeChange[],
  archiveBlobs: readonly Uint8Array[]
): FigSlotContent {
  const cited = new Map<number, number>()
  const blobs: Uint8Array[] = []
  const renumbered = records.map((record) =>
    mapBlobIndices(record, (index) => {
      const known = cited.get(index)
      if (known !== undefined) return known
      cited.set(index, blobs.length)
      blobs.push(archiveBlobs[index] ?? new Uint8Array())
      return blobs.length - 1
    })
  )
  return { records: renumbered, blobs }
}

/** The GUIDs of the variables and collections a document opened with `resources` goes without. */
function unreadResourceIds(resources: readonly NodeChange[]): ReadonlySet<string> {
  const ids = new Set<string>()
  const leaveOut = ({ guid }: NodeChange) => {
    if (guid) ids.add(guidToString(guid))
  }
  materializeVariableResources(new SceneGraph(), resources, {
    onUnsupported: leaveOut,
    onUnsupportedType: leaveOut,
    onUnsupportedExpression: () => undefined
  })
  return ids
}

function unreadVariables(resources: readonly NodeChange[]): FigUnreadVariable[] {
  const unread = unreadResourceIds(resources)
  const resolve = createResourceResolver(resources)
  const modesOf = collectionModeIds(resources)
  return resources
    .filter((record) => record.guid && unread.has(guidToString(record.guid)))
    .map((record) => {
      if (record.type === 'VARIABLE_SET') return { record }
      const collectionId = variableCollectionId(record, resolve, modesOf)
      return collectionId ? { record, collectionId } : { record }
    })
}

function varUint(value: number): Uint8Array {
  const bb = new ByteBuffer()
  bb.writeVarUint(value)
  return bb.toUint8Array().slice()
}

function concat(chunks: readonly Uint8Array[]): Uint8Array {
  let length = 0
  for (const chunk of chunks) length += chunk.byteLength
  const result = allocateBytes(length)
  let offset = 0
  for (const chunk of chunks) {
    result.set(chunk, offset)
    offset += chunk.byteLength
  }
  return result
}

/**
 * The archive's message with the patch applied, in `messageSchema`, which its records must read
 * the same in. Untouched records and blobs are copied as the bytes they are and only written
 * records are encoded, so the cost follows the edit. What those hold that the schema cannot is left
 * out of them and added to `leftOut`; a patch that would lose a whole record or blob throws.
 */
export function patchFigMessage(
  messageSchema: Schema,
  dataRaw: Uint8Array,
  patch: FigRecordPatch,
  leftOut: FigLeftOutValue[] = []
): Uint8Array {
  const codec = compileSchema(messageSchema)
  const { schema } = codec
  const encoded = (type: string, value: unknown) =>
    encodeWholeRecord(codec, type, value, leftOut).slice()
  const scanned = scanMessage(codec, dataRaw)
  const recordsPart = scanned.parts.find((part) => part.kind === 'records')
  // Only the records an edit changed some fields of are decoded; the rest stay bytes.
  const decode = (bytes: Uint8Array): NodeChange => {
    if (recordsPart?.kind !== 'records') throw new Error('The archive has no records')
    return schema.decode(schema.definition(recordsPart.type), new ByteBuffer(bytes))
  }
  const merged = mergeRecords(scanned.records, patch, decode)
  const blobs = (type: string) => [
    ...scanned.blobs,
    ...patch.blobs.map((bytes) => encoded(type, { bytes }))
  ]
  // Appended one by one: a document's records are far more than a call can take as arguments.
  const chunks: Uint8Array[] = []
  const appendField = (fieldId: number, values: readonly Uint8Array[]) => {
    chunks.push(varUint(fieldId), varUint(values.length))
    for (const value of values) chunks.push(value)
  }
  for (const part of scanned.parts) {
    if (part.kind === 'bytes') chunks.push(part.bytes)
    else if (part.kind === 'blobs') appendField(part.fieldId, blobs(part.type))
    else
      appendField(
        part.fieldId,
        merged.map((entry) =>
          entry.value instanceof Uint8Array ? entry.value : encoded(part.type, entry.value)
        )
      )
  }
  if (!scanned.hasBlobs && patch.blobs.length > 0) {
    const field = schema.definition('Message').fields.find((entry) => entry.name === 'blobs')
    if (!field?.definition) throw new Error('The archive schema has no blobs')
    appendField(field.id, blobs(field.definition.name))
  }
  chunks.push(varUint(0))
  const message = concat(chunks)
  assertRecordCount(codec, message, merged.length)
  return message
}

/**
 * The archive with the patch applied, in the archive's own schema with what its records need added
 * (`figWriteSchema`), written as its reader asks for it. The document is patched and compressed
 * before this returns; the archive's images then pass through as views of `bytes`, so a save
 * holds them once. `onLeftOut` is told of the values that could not be written, if there were any.
 */
export function patchFigArchive(
  bytes: ArrayBuffer,
  patch: FigRecordPatch,
  input: FigPatchedArchiveInput,
  compress?: FigDataCompressor,
  onLeftOut?: OnFigLeftOut
): ReadableStream<Uint8Array> {
  const parts = readFigArchiveParts(bytes)
  // Widening only adds types, fields, and enum values, so the records copied as bytes read the same.
  const schema = figWriteSchema(parts.schemaDeflated)
  const leftOut: FigLeftOutValue[] = []
  const kiwiData = patchFigMessage(schema.schema, parts.dataRaw, patch, leftOut)
  const archived = [
    ...parts.images.map(([name, data]) => ({ name: `images/${name}`, data })),
    ...parts.videos.map(([name, data]) => ({ name: `videos/${name}`, data }))
  ]
  const archivedNames = new Set(archived.map(({ name }) => name))
  const canvasFig = buildFigKiwi(
    schema.deflated,
    kiwiData,
    parts.figKiwiVersion,
    compress,
    input.kind ?? parts.kind
  )
  if (leftOut.length > 0) onLeftOut?.(leftOut)
  return streamFigArchive({
    canvasFig,
    thumbnailPNG: input.thumbnailPNG,
    metaJSON: input.metaJSON,
    images: [...archived, ...input.images.filter((image) => !archivedNames.has(image.name))]
  })
}
