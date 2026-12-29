import { describe, expect, test } from 'bun:test'

import {
  ByteBuffer,
  compileSchema,
  encodeWritable,
  parseSchema,
  type RuntimeMessage
} from '../src/schema-runtime'

const codec = compileSchema(
  parseSchema(`
    enum Kind { ONE = 1; TWO = 2; }
    struct Point { float x; float y; }
    message Item { string name = 1; Kind kind = 2; Item[] items = 3; Kind[] kinds = 4; Point point = 5; Point[] points = 6; uint size = 7; byte[] bytes = 8; bool on = 9; Item inner = 10; }
  `)
)

const { schema } = codec
const item = schema.definition('Item')
const decodeItem = (bytes: Uint8Array) => schema.decode(item, new ByteBuffer(bytes))

/** A message written the strict way, which throws for what the schema cannot hold. */
function encodeItem(message: RuntimeMessage): Uint8Array {
  const bb = new ByteBuffer()
  schema.encode(item, message, bb)
  return bb.toUint8Array()
}

/** What comes back of a message, and the names of what was left out. */
function written(message: unknown) {
  const left: string[] = []
  const bytes = encodeWritable(codec, 'Item', message, (field) => left.push(field))
  return { read: decodeItem(bytes), left }
}

describe('writing what a schema can hold of a message', () => {
  test('writes a sound message as a strict write does', () => {
    const message: RuntimeMessage = {
      name: 'A',
      kind: 'TWO',
      items: [{ name: 'B' }, {}],
      kinds: ['ONE'],
      point: { x: 1, y: 2 },
      points: [{ x: 0, y: 0 }],
      size: 3,
      bytes: new Uint8Array([1, 2]),
      on: true
    }
    const left: string[] = []
    const bytes = encodeWritable(codec, 'Item', message, (field) => left.push(field))
    expect(bytes).toEqual(encodeItem(message))
    expect(left).toEqual([])
  })

  test.each([
    ['kind', 'THREE'],
    ['name', 5],
    ['size', -1],
    ['size', 'x'],
    ['on', 'yes'],
    ['point', { x: 1 }],
    ['point', 'x'],
    ['kinds', ['ONE', 'THREE']],
    ['points', [{ x: 1, y: 1 }, null]],
    ['items', 'text'],
    ['items', {}],
    ['bytes', 5],
    ['inner', 5],
    ['inner', ['text']]
  ])('leaves out %s where it holds %j', (field, value) => {
    const sound = { name: 'A', size: 1 }
    const { read, left } = written({ ...sound, [field]: value })
    expect(left).toEqual([field])
    const others = Object.entries(sound).filter(([name]) => name !== field)
    expect(read).toEqual(decodeItem(encodeItem(Object.fromEntries(others))))
  })

  test('writes text in the place of a message as a strict write does', () => {
    expect(written({ inner: 'text' })).toEqual({ read: { inner: {} }, left: [] })
    expect(encodeWritable(codec, 'Item', { inner: 'text' })).toEqual(encodeItem({ inner: 'text' }))
  })

  test('leaves a strict write as strict as it was', () => {
    written({ kind: 'THREE' })
    expect(() => encodeItem({ kind: 'THREE' })).toThrow()
  })

  test('costs a list of messages only what is wrong in it', () => {
    const { read, left } = written({ items: [{ name: 'A', kind: 'THREE' }, null, { name: 'B' }] })
    expect(read).toEqual({ items: [{ name: 'A' }, { name: 'B' }] })
    expect(left).toEqual(['items', 'kind'])
  })

  test('keeps the characters after a null character in their places', () => {
    expect(written({ name: 'a\0b' })).toEqual({ read: { name: 'a\uFFFDb' }, left: [] })
  })
})
