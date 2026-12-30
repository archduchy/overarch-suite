import { expect, test } from 'bun:test'

import {
  JOURNAL_START,
  bytesReader,
  describeState,
  noteRecord,
  readTile,
  scanJournal,
  stateRecord,
  tileId,
  tileRecord
} from '#pixels/journal/format'
import { JournalLog } from '#pixels/journal/log'
import { Stroke } from '#pixels/stroke/stroke'
import { TILE_BYTES, keyOf, type TileGrid } from '#pixels/tiles'

import { differences, expectSamePixels, photoGrid, plainGrid } from '../helpers'
import { MemoryFile } from '../memory-file'

function paint(grid: TileGrid, x: number): void {
  const brush = { size: 60, hardness: 0.5, flow: 1, opacity: 1, spacing: 0.1 }
  const stroke = new Stroke(grid, { ...brush, color: [x & 255, 9, 200] })
  stroke.line({ x, y: 20 }, { x: x + 60, y: 280 })
  stroke.finish()
}

const cut = (file: MemoryFile, size: number) => {
  const short = new MemoryFile()
  short.bytes = file.bytes.slice(0, size)
  return short
}

test('states come back pixel for pixel, and a tile is stored only once', async () => {
  const file = new MemoryFile()
  const log = new JournalLog(file)
  const grid = photoGrid(700, 300)
  const kept: { name: string; grid: TileGrid }[] = []
  for (const x of [100, 300, 500]) {
    paint(grid, x)
    const state = await describeState(grid)
    await log.addState(state, grid.tiles.values())
    log.addNote({ shows: state.name, x })
    kept.push({ name: state.name, grid: grid.clone() })
  }
  const size = log.size
  const again = await describeState(grid)
  await log.addState(again, grid.tiles.values())
  expect(log.size).toBe(size)
  // Six tiles in all, then at most four changed ones per stroke.
  expect(size).toBeLessThan(15 * TILE_BYTES)
  expect(file.flushed).toBe(7)

  const opened = new JournalLog(file)
  expect(opened.found.damaged).toBe(false)
  expect(opened.found.entries.map((entry) => entry.kind)).toEqual([
    'state',
    'note',
    'state',
    'note',
    'state',
    'note'
  ])
  expect(opened.found.entries[5]).toEqual({ kind: 'note', note: { shows: again.name, x: 500 } })
  for (const { name, grid: was } of kept) {
    const got = opened.readState(name)
    if (!got) throw new Error('state missing')
    expectSamePixels(got, was)
  }
  expect(opened.readState('px-none')).toBeNull()
})

test('a name depends on pixels, places and size, nothing else', async () => {
  const a = await describeState(photoGrid(300, 300))
  expect(a.name).toMatch(/^px-[0-9a-f]{32}$/)
  expect((await describeState(photoGrid(300, 300))).name).toBe(a.name)
  expect((await describeState(photoGrid(300, 301))).name).not.toBe(a.name)
  const moved = photoGrid(600, 300)
  const tile = moved.tiles.get(keyOf(0, 0))
  if (!tile) throw new Error('no tile')
  moved.tiles = new Map([[keyOf(0, 0), tile]])
  const first = await describeState(moved)
  moved.tiles = new Map([[keyOf(1, 0), tile]])
  expect((await describeState(moved)).name).not.toBe(first.name)
})

test('a file cut off anywhere is good up to the last whole record', async () => {
  const file = new MemoryFile()
  const log = new JournalLog(file)
  const grid = plainGrid(512, 256, [1, 2, 3, 255])
  await log.addState(await describeState(grid), grid.tiles.values())
  const first = log.size
  log.addNote('second')
  const second = log.size
  for (let size = 0; size <= second; size++) {
    const got = scanJournal(bytesReader(file.bytes.subarray(0, size)), size)
    const states = got.entries.filter((entry) => entry.kind === 'state').length
    const notes = got.entries.length - states
    expect([states, notes]).toEqual([size >= first ? 1 : 0, size >= second ? 1 : 0])
    expect(got.end).toBeLessThanOrEqual(size)
  }
  const torn = cut(file, second - 1)
  const opened = new JournalLog(torn)
  expect([opened.found.damaged, opened.size, torn.bytes.length]).toEqual([true, first, first])
  opened.addNote('after')
  expect(new JournalLog(torn).found.entries.at(-1)).toEqual({ kind: 'note', note: 'after' })
})

test('one wrong bit ends the good part right before its record', async () => {
  const file = new MemoryFile()
  const log = new JournalLog(file)
  const grid = photoGrid(100, 100)
  log.addNote(1)
  const good = log.size
  await log.addState(await describeState(grid), grid.tiles.values())
  for (const at of [good, good + 5, good + 8, good + 40, good + 5000]) {
    const bytes = file.bytes.slice()
    bytes[at] ^= 1
    const got = scanJournal(bytesReader(bytes), bytes.length)
    expect([got.end, got.damaged, got.entries.length]).toEqual([good, true, 1])
  }
  const other = scanJournal(bytesReader(new Uint8Array(50).fill(7)), 50)
  expect([other.end, other.damaged]).toEqual([0, true])
})

test('a full disk throws and leaves the journal as it was', async () => {
  const file = new MemoryFile()
  const log = new JournalLog(file)
  log.addNote('kept')
  const size = log.size
  file.room = size + 1000
  const grid = photoGrid(300, 300)
  const state = await describeState(grid)
  const error = await log.addState(state, grid.tiles.values()).catch((reason: unknown) => reason)
  expect(error).toBeInstanceOf(Error)
  expect(log.hasState(state.name)).toBe(false)
  expect(new JournalLog(cut(file, Infinity)).found.entries).toEqual([
    { kind: 'note', note: 'kept' }
  ])
  file.room = Infinity
  await log.addState(state, grid.tiles.values())
  const back = new JournalLog(file).readState(state.name)
  if (!back) throw new Error('state missing')
  expectSamePixels(back, grid)
})

test('copying keeps the wanted states and leaves the tiles of others behind', async () => {
  const file = new MemoryFile()
  const log = new JournalLog(file)
  const a = photoGrid(600, 300)
  const b = photoGrid(600, 300, true, 99)
  const stateA = await describeState(a)
  const stateB = await describeState(b)
  await log.addState(stateA, a.tiles.values())
  await log.addState(stateB, b.tiles.values())
  const small = new MemoryFile()
  const copy = log.copyTo(small, [
    { kind: 'state', state: stateB },
    { kind: 'note', note: null }
  ])
  expect(copy.size).toBeLessThan(log.size * 0.6)
  const opened = new JournalLog(small)
  expect(opened.readState(stateA.name)).toBeNull()
  const got = opened.readState(stateB.name)
  if (!got) throw new Error('state missing')
  expectSamePixels(got, b)
})

test('the records also work without a file', async () => {
  const grid = photoGrid(256, 256)
  const tile = grid.tiles.get(keyOf(0, 0))
  if (!tile) throw new Error('no tile')
  const id = await tileId(tile)
  const state = await describeState(grid)
  const parts = [JOURNAL_START, tileRecord(id, tile), stateRecord(state), noteRecord({ a: [1] })]
  const bytes = new Uint8Array(await new Blob(parts).arrayBuffer())
  const got = scanJournal(bytesReader(bytes), bytes.length)
  expect(got.entries).toEqual([
    { kind: 'state', state },
    { kind: 'note', note: { a: [1] } }
  ])
  const place = got.tiles.get(id)
  if (!place) throw new Error('tile missing')
  expect(differences(readTile(bytesReader(bytes), place) ?? [], tile)).toBe(0)
})
