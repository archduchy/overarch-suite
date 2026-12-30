import { expect, test } from 'bun:test'
import { deflateSync, inflateRawSync } from 'node:zlib'

import { adler32, crc32, joinAdler32 } from '#pixels/png/checksums'
import { PNGError, decodePNG } from '#pixels/png/decode'
import { DEFLATE_END, deflatePiece } from '#pixels/png/deflate'
import { PNGWriter, encodePNG } from '#pixels/png/encode'
import { TileGrid, keyOf } from '#pixels/tiles'

import { differences, expectSamePixels, numbers, photo, photoGrid } from '../helpers'

function unpack(pieces: Uint8Array[]): Uint8Array {
  return inflateRawSync(Buffer.concat([...pieces, DEFLATE_END]))
}

test('packed pieces unpack to the same bytes with an ordinary unpacker', () => {
  const next = numbers(3)
  const long = 'design '.repeat(9000)
  const inputs = [
    new Uint8Array(0),
    Uint8Array.of(5),
    Uint8Array.of(1, 2, 3, 4),
    new Uint8Array(300_000),
    new TextEncoder().encode(long),
    Uint8Array.from({ length: 200_000 }, () => next()),
    Uint8Array.from({ length: 200_000 }, () => next() & 3),
    Uint8Array.from({ length: 100_000 }, (_, i) => (i % 32_768 < 8 ? i % 32_768 : next())),
    // Counts that grow like this ask for codes longer than deflate allows.
    Uint8Array.from({ length: 32_000 }, (_, i) => Math.clz32(i + 1))
  ]
  for (const input of inputs) {
    expect(differences(unpack([deflatePiece(input)]), input)).toBe(0)
  }
  const joined = unpack(inputs.map(deflatePiece))
  expect(differences(joined, Buffer.concat(inputs))).toBe(0)
})

test('codes stay within their limit for very uneven counts', () => {
  const parts: number[] = []
  let a = 1
  let b = 1
  for (let symbol = 0; symbol < 22; symbol++) {
    for (let i = 0; i < a; i++) parts.push(symbol * 11)
    ;[a, b] = [b, a + b]
  }
  const next = numbers(5)
  const mixed = parts
    .map((value) => ({ value, at: next() }))
    .sort((x, y) => x.at - y.at)
    .map(({ value }) => value)
  const input = Uint8Array.from(mixed)
  expect(differences(unpack([deflatePiece(input)]), input)).toBe(0)
})

test('checksums join and match known values', () => {
  const text = new TextEncoder().encode('123456789')
  expect(crc32(text)).toBe(0xcbf43926)
  expect(adler32(text)).toBe(0x091e01de)
  const all = Uint8Array.from({ length: 200_001 }, (_, i) => i * 7)
  const one = adler32(all.subarray(0, 70_000))
  const two = adler32(all.subarray(70_000))
  expect(joinAdler32(one, two, 130_001)).toBe(adler32(all))
  expect(joinAdler32(1, adler32(all), all.length)).toBe(adler32(all))
})

test('a PNG keeps every value, also the colour of see-through pixels', async () => {
  for (const [w, h] of [
    [700, 500],
    [1, 1],
    [256, 256],
    [257, 511]
  ]) {
    const grid = photoGrid(w, h)
    expectSamePixels(await decodePNG(encodePNG(grid)), grid)
  }
})

test('empty tiles beside painted ones survive', async () => {
  const grid = photoGrid(1000, 600)
  for (const [x, y] of [
    [1, 0],
    [3, 0],
    [0, 1],
    [2, 2]
  ]) {
    grid.tiles.delete(keyOf(x, y))
  }
  expectSamePixels(await decodePNG(encodePNG(grid)), grid)
  const blank = new TileGrid(3000, 2000)
  const file = encodePNG(blank)
  expect(file.length).toBeLessThan(200_000)
  expect((await decodePNG(file)).tiles.size).toBe(0)
})

test('the writer packs only bands that changed, and the file is the same as a fresh one', async () => {
  const grid = photoGrid(600, 1200)
  const writer = new PNGWriter()
  expect(writer.stale(grid)).toEqual([0, 1, 2, 3, 4])
  writer.encode(grid)
  expect(writer.stale(grid)).toEqual([])
  const key = keyOf(1, 2)
  const tile = grid.tiles.get(key)?.slice()
  if (!tile) throw new Error('no tile')
  tile.fill(9, 0, 5000)
  grid.tiles.set(key, tile)
  expect(writer.stale(grid)).toEqual([2])
  const file = writer.encode(grid)
  expect(differences(file, encodePNG(grid))).toBe(0)
  expectSamePixels(await decodePNG(file), grid)
})

function chunk(type: string, data: Uint8Array): Buffer {
  const body = Buffer.concat([Buffer.from(type, 'latin1'), data])
  const out = Buffer.alloc(body.length + 8)
  out.writeUInt32BE(data.length, 0)
  body.copy(out, 4)
  out.writeUInt32BE(crc32(body), body.length + 4)
  return out
}

/** A PNG as another program might write it. */
function foreign(w: number, h: number, type: number, raw: Uint8Array, extra: Buffer[] = []) {
  const head = Buffer.alloc(13)
  head.writeUInt32BE(w, 0)
  head.writeUInt32BE(h, 4)
  head[8] = 8
  head[9] = type
  const sign = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])
  const end = chunk('IEND', new Uint8Array(0))
  return new Uint8Array(
    Buffer.concat([sign, chunk('IHDR', head), ...extra, chunk('IDAT', deflateSync(raw)), end])
  )
}

test('reads the other 8-bit kinds and every row filter', async () => {
  const rgb = await decodePNG(foreign(2, 1, 2, Uint8Array.of(0, 1, 2, 3, 4, 5, 6)))
  expect([...rgb.toRgba()]).toEqual([1, 2, 3, 255, 4, 5, 6, 255])
  const grey = await decodePNG(foreign(2, 1, 4, Uint8Array.of(0, 9, 8, 7, 6)))
  expect([...grey.toRgba()]).toEqual([9, 9, 9, 8, 7, 7, 7, 6])
  const colors = chunk('PLTE', Uint8Array.of(1, 2, 3, 4, 5, 6))
  const clear = chunk('tRNS', Uint8Array.of(0))
  const palette = await decodePNG(foreign(2, 1, 3, Uint8Array.of(0, 1, 0), [colors, clear]))
  expect([...palette.toRgba()]).toEqual([4, 5, 6, 255, 1, 2, 3, 0])
  const key = chunk('tRNS', Uint8Array.of(0, 7))
  const keyed = await decodePNG(foreign(2, 1, 0, Uint8Array.of(0, 7, 8), [key]))
  expect([...keyed.toRgba()]).toEqual([7, 7, 7, 0, 8, 8, 8, 255])

  const px = photo(3, 5)
  const raw = new Uint8Array(13 * 5)
  for (let y = 0; y < 5; y++) {
    raw[y * 13] = y
    for (let x = 0; x < 12; x++) {
      const at = (dx: number, dy: number) =>
        x + dx < 0 || y + dy < 0 ? 0 : px[(y + dy) * 12 + x + dx]
      const [a, b, c] = [at(-4, 0), at(0, -1), at(-4, -1)]
      const p = a + b - c
      const [pa, pb, pc] = [Math.abs(p - a), Math.abs(p - b), Math.abs(p - c)]
      const upper = pb <= pc ? b : c
      const guess = pa <= pb && pa <= pc ? a : upper
      raw[y * 13 + 1 + x] = px[y * 12 + x] - [0, a, b, (a + b) >> 1, guess][y]
    }
  }
  expect(differences((await decodePNG(foreign(3, 5, 6, raw))).toRgba(), px)).toBe(0)
})

test('broken, cut off, oversized and lying files are refused', async () => {
  const good = encodePNG(photoGrid(300, 300))
  const refuse = async (file: Uint8Array) => {
    const error = await decodePNG(file).catch((reason: unknown) => reason)
    expect(error).toBeInstanceOf(PNGError)
  }
  await refuse(new Uint8Array(0))
  await refuse(new Uint8Array(100))
  await refuse(good.subarray(0, -20))
  const damaged = good.slice()
  damaged[good.length >> 1] ^= 4
  await refuse(damaged)
  await refuse(foreign(30_000, 30_000, 6, new Uint8Array(10)))
  await refuse(foreign(100, 100, 6, new Uint8Array(10)))
  await refuse(foreign(1, 1, 6, new Uint8Array(1_000_000)))
})
