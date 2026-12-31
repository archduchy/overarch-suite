import { expect, test } from 'bun:test'

import { readModelBinary } from '#core/io/formats/roblox/read/binary'

const u32 = (value: number) =>
  [value, value >> 8, value >> 16, value >> 24].map((byte) => byte & 255)
const text = (value: string) => [...u32(value.length), ...new TextEncoder().encode(value)]

/** Referents as a file holds them: steps from one to the next, highest bytes first. */
function referents(...values: number[]): number[] {
  const steps = values.map((value, index) => value - (values[index - 1] ?? 0))
  const coded = steps.map((step) => ((step << 1) ^ (step >> 31)) >>> 0)
  return [24, 16, 8, 0].flatMap((shift) => coded.map((value) => (value >>> shift) & 255))
}

interface Part {
  name: string
  data: Uint8Array
  packed?: Uint8Array
}

const part = (name: string, data: number[]): Part => ({ name, data: Uint8Array.from(data) })

function model(...parts: Part[]): Uint8Array {
  const magic = [0x3c, 0x72, 0x6f, 0x62, 0x6c, 0x6f, 0x78, 0x21, 0x89, 0xff, 0x0d, 0x0a, 0x1a, 0x0a]
  const bytes = [...parts, part('END\0', [])].flatMap(({ name, data, packed }) => [
    ...new TextEncoder().encode(name),
    ...u32(packed?.length ?? 0),
    ...u32(data.length),
    ...u32(0),
    ...(packed ?? data)
  ])
  return Uint8Array.from([...magic, ...Array.from({ length: 18 }, () => 0), ...bytes])
}

const frames = (...ids: number[]) =>
  part('INST', [...u32(0), ...text('Frame'), 0, ...u32(ids.length), ...referents(...ids)])
const placed = (...pairs: [child: number, parent: number][]) =>
  part('PRNT', [
    0,
    ...u32(pairs.length),
    ...referents(...pairs.map(([child]) => child)),
    ...referents(...pairs.map(([, parent]) => parent))
  ])

test('objects stand in the ones the file puts them in', async () => {
  const [root, ...others] = await readModelBinary(
    model(frames(0, 1, 2), placed([2, 1], [1, 0], [0, -1]))
  )
  expect(others).toEqual([])
  expect([root.referent, root.children[0].referent]).toEqual(['0', '1'])
  expect(root.children[0].children[0].referent).toBe('2')
})

test.each([
  ['stands in two places', placed([0, -1], [1, 0], [0, 1])],
  ['stands in itself', placed([0, -1], [1, 1])],
  ['stands in what it holds', placed([0, 1], [1, 0])]
])('a file whose object %s is refused', async (_, places) => {
  await expect(readModelBinary(model(frames(0, 1), places))).rejects.toThrow(
    'The file is damaged: its objects do not stand in one another'
  )
})

test('a packed part that holds more than it says is refused', async () => {
  const whole = frames(0, 1)
  const honest = { ...whole, packed: Bun.zstdCompressSync(whole.data) }
  expect(await readModelBinary(model(honest, placed([0, -1], [1, 0])))).toHaveLength(1)
  const larger = Bun.zstdCompressSync(Uint8Array.from([...whole.data, ...u32(0)]))
  await expect(readModelBinary(model({ ...whole, packed: larger }))).rejects.toThrow(
    'The file is damaged: a packed part does not unpack'
  )
})
