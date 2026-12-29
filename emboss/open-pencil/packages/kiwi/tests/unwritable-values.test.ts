import { afterEach, describe, expect, test } from 'bun:test'

import {
  ByteBuffer,
  compileSchema,
  encodeWritable,
  parseSchema,
  UnwritableValueError
} from '../src/schema-runtime'

const codec = compileSchema(
  parseSchema(`
    enum Kind { ONE = 1; TWO = 2; }
    struct Nothing { }
    message Item { string name = 1; Kind kind = 2; Item[] items = 3; float[] sizes = 4; Nothing[] nothings = 5; uint size = 6; byte[] bytes = 7; Item inner = 8; int64 signed = 9; uint64 big = 10; }
  `)
)
const { schema } = codec
const item = schema.definition('Item')

const RealBytes = globalThis.Uint8Array

/** Has every byte array of more than `limit` bytes fail as one does that memory has no room for. */
function failAbove(limit: number): number[] {
  const refused: number[] = []
  globalThis.Uint8Array = new Proxy(RealBytes, {
    construct(target, args) {
      const [size] = args
      if (typeof size === 'number' && size > limit) {
        refused.push(size)
        throw new RangeError('Array buffer allocation failed')
      }
      return Reflect.construct(target, args)
    }
  })
  return refused
}

afterEach(() => {
  globalThis.Uint8Array = RealBytes
})

const cycle: Record<string, unknown> = { name: 'Around' }
cycle.inner = cycle

function nested(depth: number): Record<string, unknown> {
  let value: Record<string, unknown> = { name: 'Innermost' }
  for (let level = 0; level < depth; level++) value = { inner: value }
  return value
}

/** Values the runtime itself, rather than a check, would refuse with an error of its own. */
const UNWRITABLE: [string, string, unknown][] = [
  ['text that is no number', 'big', 'many'],
  ['text that is no signed number', 'signed', '1.5'],
  ['an object without a text form', 'big', Object.create(null)],
  ['a number past 64 bits', 'big', 2n ** 64n],
  ['a bigint for an enum', 'kind', 5n],
  ['an object that holds itself for an enum', 'kind', cycle],
  ['bytes that are bigints', 'bytes', [1n]],
  ['bytes that are symbols', 'bytes', [Symbol('byte')]],
  ['a view that is no list', 'sizes', new DataView(new ArrayBuffer(8))],
  ['bigints for numbers', 'sizes', new BigInt64Array(2)],
  ['items the schema has no room for', 'nothings', [{}]],
  ['a number past 32 bits', 'size', 2 ** 32]
]

describe('a value the schema cannot hold', () => {
  test.each(UNWRITABLE)('is told apart as %s', (_what, field, value) => {
    const left: string[] = []
    const bytes = encodeWritable(codec, 'Item', { name: 'A', [field]: value }, (name) =>
      left.push(name)
    )
    expect(schema.decode(item, new ByteBuffer(bytes))).toEqual({ name: 'A' })
    expect(left).toEqual([field])
    const strict = () =>
      schema.write(item.fields[item.positions.get(field) ?? -1], value as never, new ByteBuffer())
    if (value !== cycle && field !== 'sizes') expect(strict).toThrow(UnwritableValueError)
  })

  test('costs a message that holds itself, or nests without end, that much of it', () => {
    const left: [string, number][] = []
    const write = (message: unknown) =>
      schema.decode(
        item,
        new ByteBuffer(
          encodeWritable(codec, 'Item', message, (field, within) =>
            left.push([field, within.length])
          )
        )
      )
    expect(write({ name: 'A', inner: cycle })).toEqual({ name: 'A', inner: { name: 'Around' } })
    expect(left).toEqual([['inner', 2]])
    left.length = 0
    expect(write({ name: 'A', inner: nested(20_000) })).toMatchObject({ name: 'A' })
    expect(left).toEqual([['inner', 500]])
  })

  test('is named with the messages it sits in', () => {
    const bad = { name: 'Bad', size: -1 }
    const message = { items: [{ name: 'Good' }, { inner: bad }] }
    const found: unknown[] = []
    encodeWritable(codec, 'Item', message, (field, within) => found.push([field, ...within]))
    expect(found).toEqual([['size', message, message.items[1], bad]])
  })
})

describe('a write that memory has no room for', () => {
  const message = { name: 'A', items: Array.from({ length: 200 }, () => ({ name: 'Some words' })) }

  test('fails rather than leaving out what did not fit', () => {
    const refused = failAbove(1024)
    const left: string[] = []
    expect(() => encodeWritable(codec, 'Item', message, (field) => left.push(field))).toThrow(
      'Out of memory: a message cannot take'
    )
    expect(left).toEqual([])
    expect(refused).toHaveLength(1)
  })

  test('leaves the codec able to write the next message', () => {
    failAbove(1024)
    expect(() => encodeWritable(codec, 'Item', message)).toThrow()
    globalThis.Uint8Array = RealBytes
    const found: number[] = []
    encodeWritable(codec, 'Item', { size: -1 }, (_field, within) => found.push(within.length))
    expect(found).toEqual([1])
  })

  // Neither reserves what it asks for: one is refused by the test, one by the buffer.
  test('asks for twice the bytes past 1 GB, where a shift would give a negative size', () => {
    const bb = new ByteBuffer()
    bb.length = 2 ** 30
    const refused = failAbove(1024)
    expect(() => bb.writeByte(1)).toThrow('Out of memory: a message cannot take')
    expect(refused).toEqual([2 * (2 ** 30 + 1)])
    bb.length = 2 ** 31
    expect(() => bb.writeByte(1)).toThrow('Out of memory: a message cannot take')
    expect(refused[1]).toBe(2 ** 32 - 1)
  })

  test('says so for a message longer than a file can hold', () => {
    const bb = new ByteBuffer()
    bb.length = 2 ** 32 - 1
    expect(() => bb.writeByte(1)).toThrow('Out of memory')
  })
})
