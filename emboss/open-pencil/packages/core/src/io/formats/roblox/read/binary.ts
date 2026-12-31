import { isZstdCompressed } from '@open-pencil/kiwi/fig'
import { loadFigDataDecompressor, type FigDataDecompressor } from '@open-pencil/kiwi/fig/container'

import { ByteReader } from './bytes'
import { unpackLZ4 } from './lz4'
import type { ReadObject, ReadValue } from './objects'

/** How a binary Roblox file starts: `<roblox!`, then bytes a text transfer would break. */
const MAGIC = [0x3c, 0x72, 0x6f, 0x62, 0x6c, 0x6f, 0x78, 0x21, 0x89, 0xff, 0x0d, 0x0a, 0x1a, 0x0a]
const HEADER_BYTES = 32
/** What the parts of one file may unpack to together. */
const MOST_UNPACKED_BYTES = 1024 * 1024 * 1024
const MOST_OBJECTS = 5_000_000

export function isBinaryModel(bytes: Uint8Array): boolean {
  return MAGIC.every((byte, index) => bytes[index] === byte)
}

interface Part {
  name: string
  reader: ByteReader
}

/** The file's parts one after another, unpacked as each is asked for. */
function* partsOf(bytes: Uint8Array, unpackZstd: FigDataDecompressor): Generator<Part> {
  const file = new ByteReader(bytes, HEADER_BYTES)
  let unpacked = 0
  for (;;) {
    const name = file.ascii(4)
    const packedSize = file.uint32()
    const size = file.uint32()
    file.skip(4)
    unpacked += size
    if (unpacked > MOST_UNPACKED_BYTES) throw new Error('The file is too large to read')
    const packed = file.bytes(packedSize || size)
    if (name === 'END\0') return
    let data = packed
    if (packedSize > 0)
      data = isZstdCompressed(packed) ? unpackZstd(packed) : unpackLZ4(packed, size)
    if (data.length !== size) throw new Error('The file is damaged: a packed part does not unpack')
    yield { name, reader: new ByteReader(data) }
  }
}

/** Reads `count` values of one property; `null` for the kinds no look depends on. */
type ColumnReader = (reader: ByteReader, count: number) => ReadValue[]

const columns = (reader: ByteReader, count: number, across: number) =>
  Array.from({ length: across }, () => reader.floats(count))

const stopsOf = <T>(reader: ByteReader, value: () => T) =>
  Array.from({ length: reader.uint32() }, () => {
    const stop = { at: reader.float32(), value: value() }
    reader.skip(4)
    return stop
  })

const each = (count: number, read: (index: number) => ReadValue) =>
  Array.from({ length: count }, (_, index) => read(index))

const COLUMN_READERS: Readonly<Partial<Record<number, ColumnReader>>> = {
  0x01: (reader, count) => each(count, () => ({ type: 'string', value: reader.string() })),
  0x02: (reader, count) => each(count, () => ({ type: 'bool', value: reader.uint8() !== 0 })),
  0x03: (reader, count) => reader.ints(count).map((value) => ({ type: 'int', value })),
  0x04: (reader, count) => reader.floats(count).map((value) => ({ type: 'float', value })),
  0x05: (reader, count) => each(count, () => ({ type: 'float', value: reader.float64() })),
  0x06: (reader, count) => {
    const scales = reader.floats(count)
    const offsets = reader.ints(count)
    return each(count, (index) => ({
      type: 'UDim',
      value: { scale: scales[index], offset: offsets[index] }
    }))
  },
  0x07: (reader, count) => {
    const [xScales, yScales] = columns(reader, count, 2)
    const xOffsets = reader.ints(count)
    const yOffsets = reader.ints(count)
    return each(count, (index) => ({
      type: 'UDim2',
      value: {
        x: { scale: xScales[index], offset: xOffsets[index] },
        y: { scale: yScales[index], offset: yOffsets[index] }
      }
    }))
  },
  0x0c: (reader, count) => {
    const [r, g, b] = columns(reader, count, 3)
    return each(count, (index) => ({
      type: 'Color3',
      value: { r: r[index], g: g[index], b: b[index] }
    }))
  },
  0x0d: (reader, count) => {
    const [x, y] = columns(reader, count, 2)
    return each(count, (index) => ({ type: 'Vector2', value: { x: x[index], y: y[index] } }))
  },
  0x12: (reader, count) => reader.uints(count).map((value) => ({ type: 'token', value })),
  0x15: (reader, count) =>
    each(count, () => ({ type: 'NumberSequence', value: stopsOf(reader, () => reader.float32()) })),
  0x16: (reader, count) =>
    each(count, () => ({
      type: 'ColorSequence',
      value: stopsOf(reader, () => ({
        r: reader.float32(),
        g: reader.float32(),
        b: reader.float32()
      }))
    })),
  0x18: (reader, count) => {
    const [left, top, right, bottom] = columns(reader, count, 4)
    return each(count, (index) => ({
      type: 'Rect',
      value: {
        x: left[index],
        y: top[index],
        width: right[index] - left[index],
        height: bottom[index] - top[index]
      }
    }))
  },
  0x1a: (reader, count) => {
    const [r, g, b] = [reader.bytes(count), reader.bytes(count), reader.bytes(count)]
    return each(count, (index) => ({
      type: 'Color3',
      value: { r: r[index] / 255, g: g[index] / 255, b: b[index] / 255 }
    }))
  },
  0x20: (reader, count) =>
    each(count, () => {
      const asset = reader.string()
      const weight = reader.uint16()
      const italic = reader.uint8() === 1
      reader.string()
      return { type: 'Font', value: { asset, weight, italic } }
    }),
  0x22: (reader, count) => {
    const kinds = reader.ints(count)
    const addresses = Array.from({ length: reader.uint32() }, () => reader.string())
    let next = 0
    return kinds.map((kind) => ({ type: 'Content', value: kind === 1 ? addresses[next++] : null }))
  }
}

interface ObjectClass {
  name: string
  objects: (ReadObject & { properties: Map<string, ReadValue> })[]
}

/** Older files name some properties as they were called then. */
const RENAMED: Readonly<Record<string, string>> = { BackgroundColor: 'BackgroundColor3' }

function readClass(reader: ByteReader, byReferent: Map<number, ReadObject>): [number, ObjectClass] {
  const id = reader.uint32()
  const name = reader.string()
  reader.skip(1)
  const count = reader.uint32()
  if (byReferent.size + count > MOST_OBJECTS)
    throw new Error('The file has too many objects to read')
  const objects = reader.referents(count).map((referent) => {
    const object = {
      className: name,
      name,
      referent: String(referent),
      properties: new Map<string, ReadValue>(),
      children: []
    }
    byReferent.set(referent, object)
    return object
  })
  return [id, { name, objects }]
}

function readProperty(reader: ByteReader, classes: ReadonlyMap<number, ObjectClass>): void {
  const objects = classes.get(reader.uint32())?.objects
  const saved = reader.string()
  if (!objects || reader.atEnd) return
  const read = COLUMN_READERS[reader.uint8()]
  if (!read) return
  const name = RENAMED[saved] ?? saved
  read(reader, objects.length).forEach((value, index) => {
    const object = objects[index]
    // An address is saved as plain text in a binary file.
    const isAddress = value.type === 'string' && (name === 'Image' || name.endsWith('Image'))
    object.properties.set(name, isAddress ? { type: 'Content', value: value.value || null } : value)
    if (name === 'Name' && value.type === 'string') object.name = value.value
  })
}

const misplaced = () => new Error('The file is damaged: its objects do not stand in one another')

/** Refuses objects that stand in themselves or in what they hold: no root leads to them. */
function checkPlaces(roots: readonly ReadObject[], places: number): void {
  const waiting = [...roots]
  let reached = 0
  for (let object = waiting.pop(); object; object = waiting.pop()) {
    reached++
    for (const child of object.children) waiting.push(child)
  }
  if (reached !== places) throw misplaced()
}

/** The objects of a `.rbxm` or `.rbxl` file. */
export async function readModelBinary(bytes: Uint8Array): Promise<ReadObject[]> {
  const unpackZstd = await loadFigDataDecompressor()
  const byReferent = new Map<number, ReadObject>()
  const classes = new Map<number, ObjectClass>()
  const roots: ReadObject[] = []
  const placed = new Set<ReadObject>()
  for (const { name, reader } of partsOf(bytes, unpackZstd)) {
    if (name === 'INST') classes.set(...readClass(reader, byReferent))
    else if (name === 'PROP') readProperty(reader, classes)
    else if (name === 'PRNT') {
      reader.skip(1)
      const count = reader.uint32()
      const children = reader.referents(count)
      const parents = reader.referents(count)
      children.forEach((referent, index) => {
        const child = byReferent.get(referent)
        if (!child) return
        if (placed.has(child)) throw misplaced()
        placed.add(child)
        ;(byReferent.get(parents[index])?.children ?? roots).push(child)
      })
    }
  }
  checkPlaces(roots, placed.size)
  return roots
}
