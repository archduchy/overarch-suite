import { expect, test, vi } from 'bun:test'

import {
  bleedKind,
  fringeKind,
  layerMaskKind,
  refineKind,
  twoLinesKind
} from '#pixels/cutout/kinds'
import { FULL_MASK_TILE, Mask } from '#pixels/mask/mask'
import { ellipseMask } from '#pixels/mask/shapes'
import { Stroke } from '#pixels/stroke/stroke'
import { TILE_BYTES, TILE_PIXELS, emptyTile, keyOf } from '#pixels/tiles'
import type { TileResult, WorkInputs, WorkKind } from '#pixels/work/kind'
import { tilesToRedo, workTiles } from '#pixels/work/run'
import { FULL_TILE, PortShelf } from '#pixels/work/shelf'
import { WorkerPool } from '#pixels/worker/pool'

import { oval } from '../cutout/scenes'
import { differences, photoGrid } from '../helpers'
import { withOwnWorkers } from './workers'

const grid = photoGrid(1800, 1500)
const disc = ellipseMask(1800, 1500, { x0: 100, y0: 100, x1: 1700, y1: 1400 })
const keys = [...grid.allKeys()]
const cut: WorkInputs = { pictures: { picture: grid }, masks: { cover: disc } }
const masked: WorkInputs = { pictures: { picture: grid }, masks: { mask: disc } }
const slow = fringeKind.check({ width: 30, reach: 200 })

const reasonOf = (work: Promise<unknown>) =>
  work.then(
    () => 'nothing went wrong',
    (error: Error) => error.name
  )

test('progress counts up, and the first tiles come first', async () => {
  await withOwnWorkers(2, async (pool) => {
    for (const from of [pool, null]) {
      const seen: number[] = []
      const counted: number[] = []
      const sent = vi.spyOn(pool, 'open')
      const first = [keys[30], keys[11], 12345, keys[30]]
      const settings = layerMaskKind.check({ feather: 5 })
      await workTiles(from, layerMaskKind, settings, masked, keys, (key) => seen.push(key), {
        first,
        onProgress: (done, all) => {
          expect(all).toBe(keys.length)
          counted.push(done)
        }
      })
      // Two workers answer in any order, so what counts there is the order the tiles are sent in.
      const jobs = sent.mock.calls.flatMap(([, job]) => (job && 'key' in job ? [job.key] : []))
      sent.mockRestore()
      const others = keys.filter((key) => key !== keys[30] && key !== keys[11])
      expect(from ? jobs : seen).toEqual([keys[30], keys[11], ...others])
      expect(seen.toSorted((a, b) => a - b)).toEqual(keys.toSorted((a, b) => a - b))
      expect(counted).toEqual(keys.map((_, i) => i + 1))
    }
  })
})

test('a stop leaves nothing open, and no answer comes after it', async () => {
  await withOwnWorkers(3, async (pool) => {
    for (const from of [pool, null]) {
      for (const stopAfter of [0, 1, 4]) {
        const stop = new AbortController()
        let taken = 0
        const take = () => {
          expect(stop.signal.aborted).toBe(false)
          taken++
          if (taken === stopAfter) stop.abort()
        }
        const work = workTiles(from, fringeKind, slow, cut, keys, take, { signal: stop.signal })
        if (stopAfter === 0) setTimeout(() => stop.abort(), 5)
        expect(await reasonOf(work)).toBe('AbortError')
        if (stopAfter > 0) expect(taken).toBe(stopAfter)
        expect(taken).toBeLessThan(keys.length)
        expect(pool.openJobs).toBe(0)
      }
    }
    expect(
      await reasonOf(
        workTiles(pool, fringeKind, slow, cut, keys, () => expect.unreachable(), {
          signal: AbortSignal.abort()
        })
      )
    ).toBe('AbortError')
    // The workers are as good as new.
    const settings = layerMaskKind.check({})
    let done = 0
    await workTiles(pool, layerMaskKind, settings, masked, keys, () => done++)
    expect(done).toBe(keys.length)
    expect(pool.openJobs).toBe(0)
  })
})

test('work that needs all of a picture is stopped at once by ending its own worker', async () => {
  await withOwnWorkers(1, async (pool, own) => {
    const stop = new AbortController()
    const settings = bleedKind.check({ distance: 256 })
    const inputs = { pictures: { picture: grid }, masks: {} }
    const work = workTiles(pool, bleedKind, settings, inputs, keys, () => stop.abort(), {
      signal: stop.signal
    })
    expect(await reasonOf(work)).toBe('AbortError')
    expect(own).toEqual({ started: 1, ended: 1 })
    expect(pool.openJobs).toBe(0)
  })
})

test('mistakes are told, and the workers go on afterwards', async () => {
  await withOwnWorkers(2, async (pool) => {
    const run = <S>(kind: WorkKind<S>, settings: S, inputs: WorkInputs, from = pool) =>
      reasonOf(workTiles(from, kind, settings, inputs, keys, () => undefined))
    const picture = { pictures: { picture: grid }, masks: {} }
    expect(await run(fringeKind, { ...slow, width: Number.NaN }, cut)).toBe('RangeError')
    expect(await run(refineKind, refineKind.check({}), cut)).toBe('RangeError')
    // These only show inside a worker.
    const crossed = twoLinesKind.check({
      inner: [oval(500, 500, 300, 300)],
      outer: [oval(500, 500, 100, 100)]
    })
    expect(await run(twoLinesKind, crossed, picture)).toBe('Error')
    expect(await run({ ...fringeKind, type: 'stranger' }, slow, cut)).toBe('Error')
    expect(await run(layerMaskKind, layerMaskKind.check({}), picture)).toBe('Error')
    const failing = workTiles(pool, fringeKind, fringeKind.check({}), cut, keys, () => {
      throw new TypeError('full')
    })
    expect(await reasonOf(failing)).toBe('TypeError')
    expect(pool.openJobs).toBe(0)
    expect(await run(fringeKind, fringeKind.check({}), cut)).toBe('nothing went wrong')
  })
})

test('two pieces of work at once, and painting meanwhile, change nothing', async () => {
  await withOwnWorkers(2, async (pool) => {
    const picture = photoGrid(1800, 1500)
    const settings = fringeKind.check({ width: 4, reach: 60 })
    const collect = async (from: WorkerPool | null, inputs: WorkInputs) => {
      const out = new Map<number, TileResult>()
      await workTiles(from, fringeKind, settings, inputs, keys, (key, result) => {
        out.set(key, result)
      })
      return out
    }
    const right = await collect(null, { pictures: { picture }, masks: { cover: disc } })
    const inputs = { pictures: { picture }, masks: { cover: disc } }
    const both = Promise.all([collect(pool, inputs), collect(pool, inputs)])
    const stroke = new Stroke(picture, {
      size: 300,
      hardness: 1,
      flow: 1,
      opacity: 1,
      spacing: 0.1,
      color: [9, 9, 9]
    })
    stroke.add(200, 200)
    stroke.add(1500, 1200)
    stroke.finish()
    for (const found of await both) {
      expect(found.size).toBe(right.size)
      for (const [key, { tile }] of right) {
        const other = found.get(key)?.tile
        expect(other === undefined).toBe(tile === undefined)
        if (tile && other) expect(differences(tile, other)).toBe(0)
      }
    }
  })
})

test('a pool says when it is idle', async () => {
  await withOwnWorkers(2, async ({ ports }) => {
    const open: number[] = []
    const pool = new WorkerPool(ports, { onIdle: () => open.push(pool.openJobs) })
    const settings = layerMaskKind.check({})
    await workTiles(pool, layerMaskKind, settings, masked, keys, () => undefined)
    expect(open.length).toBeGreaterThan(0)
    expect(open.every((count) => count === 0)).toBe(true)
  })
})

test('a pool that is closed ends its work', async () => {
  await withOwnWorkers(1, async (pool) => {
    const work = workTiles(pool, fringeKind, slow, cut, keys, () => undefined)
    setTimeout(() => pool.close(new RangeError('gone')), 20)
    expect(await reasonOf(work)).toBe('RangeError')
    expect(pool.openJobs).toBe(0)
  })
})

test('a tile is sent once, and the longest unused are forgotten first', () => {
  const tiles = Array.from({ length: 6 }, emptyTile)
  const shelf = new PortShelf(3 * TILE_BYTES)
  const bring = (...wanted: number[]) => {
    const { near, forget, tiles: sent } = shelf.deliver(wanted.map((i) => [0, i, tiles[i]]))
    for (const tile of sent) shelf.sent(tile)
    return { near: near.map(([, , number]) => number), forget, sent: sent.map(({ key }) => key) }
  }
  const { near, sent } = bring(0, 1, 2)
  expect(sent).toEqual(near)
  expect(bring(0, 1, 2)).toEqual({ near, forget: [], sent: [] })
  expect(bring(0).sent).toEqual([])
  expect(bring(3).forget).toEqual([])
  // One too many now, so the next job lets the longest unused one go.
  expect(bring(0).forget).toEqual([near[1]])
  expect(bring(1).sent).toEqual([near[1]])
  // What a job needs is never forgotten with it, whatever the limit says.
  const many = bring(0, 1, 2, 3, 4, 5)
  expect(many.forget).toEqual([])
  expect(bring(5).forget).toEqual(many.near.slice(0, 3))
  shelf.distrust()
  const again = bring(5)
  expect(again.sent).toEqual(many.near.slice(5))
  expect(again.forget.toSorted((a, b) => a - b)).toEqual(
    many.near.slice(3).toSorted((a, b) => a - b)
  )
  // The full mask tile never travels.
  const full = shelf.deliver([[1, 7, FULL_MASK_TILE]])
  expect(full.tiles).toEqual([])
  expect(full.near).toEqual([[1, 7, FULL_TILE]])
})

test('pictures larger than what a worker keeps', async () => {
  const large = photoGrid(4000, 2300, false)
  const mask = Mask.all(4000, 2300)
  mask.tiles.set(keyOf(0, 0), new Uint8Array(TILE_PIXELS).fill(9))
  expect(large.bytes()).toBeGreaterThan(32 * 1024 * 1024)
  await withOwnWorkers(1, async (pool) => {
    const inputs = { pictures: { picture: large }, masks: { cover: mask } }
    const settings = fringeKind.check({ width: 2, reach: 3 })
    const all = [...large.allKeys()]
    const right = new Map<number, TileResult>()
    await workTiles(null, fringeKind, settings, inputs, all, (key, made) => right.set(key, made))
    expect([...right.values()].filter(({ tile }) => tile).length).toBeGreaterThan(0)
    // Twice, so that forgotten tiles have to be sent again.
    for (let turn = 0; turn < 2; turn++) {
      await workTiles(pool, fringeKind, settings, inputs, all, (key, { tile }) => {
        expect(differences(tile ?? [], right.get(key)?.tile ?? [])).toBe(0)
      })
    }
  })
}, 60_000)

test('which tiles to make again when tiles of an input changed', () => {
  const size = { width: 1800, height: 1500 }
  const redo = <S>(kind: WorkKind<S>, given: unknown, input: string, changed: number[]) =>
    tilesToRedo(kind, kind.check(given), input, changed, keys, size).length
  const middle = [keyOf(3, 3)]
  expect(redo(layerMaskKind, {}, 'picture', middle)).toBe(1)
  expect(redo(layerMaskKind, {}, 'mask', middle)).toBe(1)
  expect(redo(layerMaskKind, { feather: 10 }, 'mask', middle)).toBe(9)
  expect(redo(fringeKind, { reach: 200 }, 'cover', [keyOf(0, 0)])).toBe(9)
  expect(redo(bleedKind, {}, 'picture', middle)).toBe(keys.length)
  expect(redo(bleedKind, { average: [1, 2, 3] }, 'picture', middle)).toBe(9)
  expect(redo(bleedKind, {}, 'picture', [])).toBe(0)
  const lines = { inner: [oval(900, 800, 40, 40)], outer: [oval(900, 800, 60, 60)] }
  expect(redo(twoLinesKind, lines, 'picture', middle)).toBe(keys.length)
  expect(redo(twoLinesKind, lines, 'picture', [keyOf(6, 0)])).toBe(1)
})
