import { describe, expect, test } from 'bun:test'

import { delay } from 'es-toolkit'

import { TileGrid, decodeInBackground, encodePNG } from '@open-pencil/pixels'
import { repoPath } from '@open-pencil/test-support/paths'

import { keptPool } from '#core/pixels/work/pool'

const url = Bun.pathToFileURL(repoPath('packages/core/src/pixels/work/strokes/worker.ts')).href

/** A pool whose workers end after `idleAfter` ms, and what became of it. */
function kept(idleAfter: number) {
  const started: Worker[] = []
  const ends: boolean[] = []
  const start = () => {
    const worker = new Worker(url)
    started.push(worker)
    return worker
  }
  const life = { count: 2, idleAfter, onEnd: (failed: boolean) => void ends.push(failed) }
  return { ...keptPool(start, life), started, ends }
}

const file = encodePNG(TileGrid.fromRgba(new Uint8Array(300 * 300 * 4).fill(90), 300, 300))

describe('workers that end by themselves', () => {
  test('stay while they are used and end once they had nothing to do for a while', async () => {
    const { pool, started, ends } = kept(400)
    expect((await decodeInBackground(pool, file)).width).toBe(300)
    await delay(200)
    expect((await decodeInBackground(pool, file)).width).toBe(300)
    await delay(250)
    expect(ends).toEqual([])
    await delay(400)
    expect(ends).toEqual([false])
    expect(pool.ended).toBeTruthy()
    expect(started).toHaveLength(2)
  })

  test('are given up when one crashes, and what they were doing fails', async () => {
    const { pool, started, ends } = kept(10_000)
    const working = decodeInBackground(pool, file)
    started[0].onerror?.(new ErrorEvent('error', { message: 'Out of memory' }))
    expect(await working.catch((error: Error) => error.message)).toBe('Out of memory')
    expect(ends).toEqual([true])
  })

  test('end when they are told to, once', () => {
    const { ends, end } = kept(10_000)
    end(new Error('The document was closed'))
    end(new Error('Again'))
    expect(ends).toEqual([false])
  })
})
