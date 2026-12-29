import { describe, expect, test } from 'bun:test'

import { effectScope, type EffectScope } from 'vue'

import { SceneGraph } from '@open-pencil/scene-graph'

import {
  offersOneBackground,
  startingBackground,
  usePictureCounts,
  type MakePictures
} from '@/app/document/export/roblox/counts'

const graph = new SceneGraph()
const screen = (nodeId: string) => ({ nodeId, text: 'text', scale: 2 }) as const

const doubling = { helps: true, limited: false }
const both = (one: number, parts: number) => ({
  one: { pictures: one, doubling },
  parts: { pictures: parts, doubling }
})

/** A stand-in for the converter that answers when told to, and knows how many run at once. */
function converter() {
  let running = 0
  const seen = { most: 0, calls: [] as string[] }
  const make: MakePictures = async (_, nodeId, options) => {
    seen.most = Math.max(seen.most, ++running)
    seen.calls.push(`${nodeId} ${options.background}`)
    try {
      await Bun.sleep(5)
      options.signal?.throwIfAborted()
      const pictures = Array.from({ length: options.background === 'one' ? 3 : 44 })
      return { screen: { pictures, doubling } }
    } finally {
      running--
    }
  }
  return { make, seen }
}

function counting(make: MakePictures) {
  const scope: EffectScope = effectScope()
  const counter = scope.run(() => usePictureCounts(make))
  if (!counter) throw new Error('No counter')
  return { ...counter, scope }
}

describe('counting a screen’s pictures', () => {
  test('gives both ways, made one after the other', async () => {
    const { make, seen } = converter()
    const { counts, start, settled } = counting(make)
    start(graph, screen('a'))
    expect(counts.value).toBeNull()
    await settled()
    expect(counts.value).toEqual(both(3, 44))
    expect(seen).toEqual({ most: 1, calls: ['a one', 'a parts'] })
  })

  test('drops what was counted for an earlier choice', async () => {
    const { make, seen } = converter()
    const { counts, start } = counting(make)
    start(graph, screen('a'))
    await Bun.sleep(1)
    start(graph, screen('b'))
    start(graph, screen('c'))
    await Bun.sleep(60)
    expect(counts.value).toEqual(both(3, 44))
    expect(seen).toEqual({ most: 1, calls: ['a one', 'c one', 'c parts'] })
  })

  test('keeps the same screen’s last counts at hand, and no other’s', async () => {
    const { counts, latest, start, settled } = counting(converter().make)
    start(graph, screen('a'))
    await settled()
    start(graph, { ...screen('a'), scale: 1 })
    expect([counts.value, latest.value]).toEqual([null, both(3, 44)])
    start(graph, screen('b'))
    expect(latest.value).toBeNull()
  })

  test('waits for a new screen’s counts though the background is chosen, and not for a new size', async () => {
    const { counts, latest, start, settled } = counting(converter().make)
    start(graph, screen('a'))
    await settled(true)
    start(graph, screen('b'))
    await settled(true)
    expect([counts.value, latest.value]).toEqual([both(3, 44), both(3, 44)])
    start(graph, { ...screen('b'), scale: 1 })
    await settled(true)
    expect([counts.value, latest.value]).toEqual([null, both(3, 44)])
  })

  test('tells why a screen cannot be counted, until another is', async () => {
    const reason = new Error('Nothing there')
    const { make } = converter()
    const { counts, failure, start, settled } = counting((from, nodeId, options) =>
      nodeId === 'bare' ? Promise.reject(reason) : make(from, nodeId, options)
    )
    start(graph, screen('bare'))
    await settled()
    expect([counts.value, failure.value]).toEqual([null, reason])
    start(graph, screen('a'))
    expect(failure.value).toBeNull()
  })

  test('is out of the way once stopped, also with its dialog gone', async () => {
    const { make, seen } = converter()
    const { counts, start, stop, scope } = counting(make)
    start(graph, screen('a'))
    await Bun.sleep(1)
    await stop()
    await make(graph, 'save', { ...screen('save'), background: 'one' })
    expect(seen.most).toBe(1)
    start(graph, screen('b'))
    scope.stop()
    await Bun.sleep(40)
    expect(counts.value).toBeNull()
  })
})

describe('which way a background starts', () => {
  test.each([
    [6, 44, 'one'],
    [5, 14, 'one'],
    [6, 19, 'one'],
    [5, 10, 'one'],
    [8, 14, 'parts'],
    [6, 11, 'parts']
  ] as const)('%i pictures against %i: %s', (one, parts, start) => {
    expect(startingBackground(both(one, parts))).toBe(start)
    expect(offersOneBackground(both(one, parts))).toBe(true)
  })

  test('is no choice where combining it saves fewer than five pictures', () => {
    for (const counts of [
      both(17, 19),
      both(2, 6),
      both(0, 4),
      both(7, 7),
      both(8, 7),
      both(15, 13),
      both(0, 0)
    ]) {
      expect(offersOneBackground(counts)).toBe(false)
      expect(startingBackground(counts)).toBe('parts')
    }
  })
})
