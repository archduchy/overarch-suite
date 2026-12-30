import { expect, test } from 'bun:test'

import { describeState } from '#pixels/journal/format'
import { PNGWriter, encodePNG } from '#pixels/png/encode'
import { Stroke } from '#pixels/stroke/stroke'
import type { TileGrid } from '#pixels/tiles'
import {
  BackgroundJournal,
  decodeInBackground,
  encodeInBackground
} from '#pixels/worker/background'
import { WorkerPool, sendInSlices } from '#pixels/worker/pool'

import { differences, expectSamePixels, photoGrid } from '../helpers'
import { withWorkers } from './pool'

function dot(grid: TileGrid, x: number): void {
  const stroke = new Stroke(grid, {
    size: 90,
    hardness: 0.4,
    flow: 1,
    opacity: 1,
    spacing: 0.1,
    color: [x & 255, 0, 90]
  })
  stroke.add(x, 100)
  stroke.finish()
}

test('a PNG packed by three workers is the same file, and painting may go on meanwhile', async () => {
  await withWorkers(3, async (pool) => {
    const grid = photoGrid(1100, 1500)
    const writer = new PNGWriter()
    const plain = encodePNG(grid)
    const packing = encodeInBackground(pool, writer, grid)
    dot(grid, 500)
    expect(differences(await packing, plain)).toBe(0)
    expect(writer.stale(grid)).toEqual([0])
    const second = await encodeInBackground(pool, writer, grid)
    expect(differences(second, encodePNG(grid))).toBe(0)
    expectSamePixels(await decodeInBackground(pool, second), grid)
    const stopped = encodeInBackground(pool, new PNGWriter(), grid, AbortSignal.abort())
    expect(await stopped.catch((error: Error) => error.name)).toBe('AbortError')
  })
})

test('the journal keeps the order, sends a tile once and gives states back', async () => {
  await withWorkers(1, async (pool) => {
    const journal = new BackgroundJournal(pool, pool.ports[0])
    const grid = photoGrid(700, 500)
    expect(await journal.entries()).toEqual({ entries: [], damaged: false })
    const states: { name: string; grid: TileGrid }[] = []
    const writes: Promise<void>[] = []
    for (const x of [100, 350, 600]) {
      dot(grid, x)
      const kept = grid.clone()
      const name = `px-${x}`
      writes.push(journal.addState(name, grid), journal.addNote({ shows: name }))
      states.push({ name, grid: kept })
    }
    await Promise.all(writes)
    for (const state of states) {
      const got = await journal.readState(state.name)
      if (!got) throw new Error('state missing')
      expectSamePixels(got, state.grid)
      expect((await describeState(got)).name).toBe((await describeState(state.grid)).name)
    }
    expect(await journal.readState('px-none')).toBeNull()
  })
})

test('a failing job says why, a dropped one ends, and a closed pool fails what is open', async () => {
  await withWorkers(1, async (pool) => {
    const broken = decodeInBackground(pool, new Uint8Array(20))
    expect(await broken.catch((error: Error) => error.message)).toContain('PNG')
    const job = pool.open('band', { width: 10, rows: 10 })
    job.drop()
    expect(await job.run().catch((error: Error) => error.name)).toBe('AbortError')
    const open = pool.open('decode', { file: encodePNG(photoGrid(600, 600)) }).run()
    pool.close(new Error('gone'))
    expect(await open.catch((error: Error) => error.message)).toBe('gone')
    expect(() => pool.open('band', { width: 1, rows: 1 })).toThrow('gone')
  })
  expect(() => new WorkerPool([]).open('band', { width: 1, rows: 1 })).toThrow()
})

test('sending in slices lets other work in between', async () => {
  let others = 0
  const timer = setInterval(() => others++, 1)
  let sent = 0
  await sendInSlices(
    Array.from({ length: 20 }, () => () => {
      const end = performance.now() + 2
      while (performance.now() < end) sent += 0
      sent++
    })
  )
  clearInterval(timer)
  expect(sent).toBe(20)
  expect(others).toBeGreaterThan(3)
})
