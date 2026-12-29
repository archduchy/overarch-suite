import { describe, expect, setDefaultTimeout, test } from 'bun:test'

import { open } from '#core-tests/helpers/fig/archive'
import { fixtureBytes, layerNamed } from '#core-tests/helpers/fig/patch'
import { WAYS } from '#core-tests/helpers/fig/resave'

import { exportFigFile } from '@open-pencil/core/io/formats/fig'
import { readZipDirectory, type FigImageEntry, type FigLeftOutValue } from '@open-pencil/fig'
import { SceneGraph } from '@open-pencil/scene-graph'
import type { Fill } from '@open-pencil/scene-graph'
import { markImageOfOthers } from '@open-pencil/scene-graph/images'
import { appendAll } from '@open-pencil/std/arrays'
import { expectDefined } from '@open-pencil/test-support/assert'
import { storeImageBytes } from '@open-pencil/test-support/scene'

import {
  FIG_PICTURES_WITHOUT_ROOM,
  fitArchive,
  imagesThatFit
} from '#core/io/formats/fig/export/images'
import { releaseFigArchive } from '#core/kiwi/fig/session/archive/access'

setDefaultTimeout(120_000)

/** What a file holds at most, beside its three other parts. */
const ROOM = 65_535 - 3
const BLACK = { r: 0, g: 0, b: 0, a: 1 }
let made = 0

/** A picture of its own, a few bytes long; the name it got. */
function addPicture(graph: SceneGraph, isOfOthers = false): string {
  const bytes = new Uint8Array(12)
  bytes.set([0x89, 0x50, 0x4e, 0x47])
  new DataView(bytes.buffer).setUint32(8, made++)
  const hash = storeImageBytes(graph, bytes)
  if (isOfOthers) markImageOfOthers(expectDefined(graph.images.get(hash), 'image'))
  return hash
}
const addPictures = (graph: SceneGraph, count: number, isOfOthers = false) =>
  Array.from({ length: count }, () => addPicture(graph, isOfOthers))

const fillOf = (imageHash: string): Fill => ({
  type: 'IMAGE',
  color: BLACK,
  opacity: 1,
  visible: true,
  imageHash,
  imageScaleMode: 'FILL'
})
/** Puts pictures to use, in layers of a hundred each. */
function use(graph: SceneGraph, hashes: readonly string[]) {
  const page = graph.getPages()[0].id
  for (let at = 0; at < hashes.length; at += 100)
    graph.createNode('RECTANGLE', page, { fills: hashes.slice(at, at + 100).map(fillOf) })
}

/** Saves a document; the pictures the file has, and how many it was said to go without. */
async function saved(graph: SceneGraph) {
  const told: (readonly FigLeftOutValue[])[] = []
  const bytes = await exportFigFile(graph, { onLeftOut: (values) => told.push(values) })
  const names = expectDefined(readZipDirectory(bytes), 'directory').map(({ name }) => name)
  const has = new Set(names.flatMap((name) => (name.startsWith('images/') ? name.slice(7) : [])))
  expect(told.length).toBeLessThanOrEqual(1)
  const without = told.flat()
  expect(
    without.every(({ name, field }) => name === '' && field === FIG_PICTURES_WITHOUT_ROOM)
  ).toBe(true)
  return { names, has, without: without.length }
}

describe('a document with more pictures than a file holds is saved', () => {
  test('whole while they fit', async () => {
    const graph = new SceneGraph()
    addPictures(graph, ROOM)
    const { has, without } = await saved(graph)
    expect([has.size, without]).toEqual([ROOM, 0])
  })

  test('without unused ones of others, then own unused, then used ones of others', async () => {
    const graph = new SceneGraph()
    const own = addPictures(graph, 30_000)
    const ownUnused = addPictures(graph, 50)
    const others = addPictures(graph, 35_500, true)
    const othersUnused = addPictures(graph, 40, true)
    use(graph, [...own, ...others])
    const count = graph.images.size
    const { has, without } = await saved(graph)
    expect([has.size, without]).toEqual([ROOM, count - ROOM])
    expect(othersUnused.some((hash) => has.has(hash))).toBe(false)
    const gone = count - ROOM - 40
    expect(ownUnused.filter((hash) => !has.has(hash))).toEqual(ownUnused.slice(50 - gone))
    expect(own.every((hash) => has.has(hash)) && others.every((hash) => has.has(hash))).toBe(true)
    // The document itself keeps them all.
    expect(graph.images.size).toBe(count)

    const more = addPictures(graph, 200, true)
    use(graph, more)
    const next = await saved(graph)
    expect(next.has.size).toBe(ROOM)
    expect(ownUnused.some((hash) => next.has.has(hash))).toBe(false)
    expect(own.every((hash) => next.has.has(hash))).toBe(true)
    const left = more.filter((hash) => !next.has.has(hash))
    expect(left).toEqual(more.slice(200 - left.length))
    expect(left.length).toBe(count + 200 - ROOM - 90)
  })

  test('without own used ones only when there is nothing else', async () => {
    const graph = new SceneGraph()
    const own = addPictures(graph, ROOM + 5)
    const others = addPictures(graph, 3, true)
    use(graph, [...others, ...own])
    const { has, without } = await saved(graph)
    expect([has.size, without]).toEqual([ROOM, 8])
    expect(others.some((hash) => has.has(hash))).toBe(false)
    expect(own.filter((hash) => !has.has(hash))).toEqual(own.slice(-5))
  })

  test('with those only plugin data names', async () => {
    const graph = new SceneGraph()
    const kept = addPicture(graph, true)
    addPictures(graph, ROOM)
    const page = graph.getPages()[0].id
    const value = JSON.stringify({ cover: kept })
    graph.createNode('RECTANGLE', page, { pluginData: [{ pluginId: 'mine', key: 'a', value }] })
    const { has, without } = await saved(graph)
    expect([has.has(kept), without]).toEqual([true, 1])
  })

  test.each(WAYS)('from an opened file, by a %s save, again and again', async (way) => {
    const graph = await open(await fixtureBytes())
    const before = Array.from(graph.images.keys())
    addPictures(graph, 66_000, true)
    graph.updateNode(layerNamed(graph, 'A').id, { opacity: 0.5 })
    if (way === 'whole') releaseFigArchive(graph)
    for (const opacity of [0.5, 0.6]) {
      graph.updateNode(layerNamed(graph, 'A').id, { opacity })
      const { has, names, without } = await saved(graph)
      expect(names).toHaveLength(65_535)
      expect(without).toBe(graph.images.size - has.size)
      expect(before.every((hash) => has.has(hash))).toBe(true)
    }
  })

  test('with its damaged values left out too', async () => {
    const graph = new SceneGraph()
    addPictures(graph, 66_000, true)
    const layer = graph.createNode('RECTANGLE', graph.getPages()[0].id, { name: 'A' })
    layer.fills = 'red' as never
    const told: FigLeftOutValue[] = []
    await exportFigFile(graph, { onLeftOut: (values) => appendAll(told, values) })
    expect(told.filter(({ field }) => field === 'fills')).toEqual([{ name: 'A', field: 'fills' }])
    expect(told.filter(({ field }) => field === FIG_PICTURES_WITHOUT_ROOM)).toHaveLength(
      66_000 - ROOM
    )
  })
})

describe('the room a file has for pictures', () => {
  const images: FigImageEntry[] = [100, 900, 50, 400].map((size, index) => ({
    name: `images/${`${index}`.repeat(40)}`,
    data: new Uint8Array(size)
  }))
  const fitted = (bytes: number) => {
    let without = 0
    const kept = imagesThatFit(new SceneGraph(), images, {
      usedNames: ['1'.repeat(40)],
      room: { entries: 10, bytes },
      noteLeftOut: () => without++
    })
    return { sizes: kept.map(({ data }) => data.length), without }
  }

  test('is told in bytes too', () => {
    const beside = 4 * (92 + 6 * 47)
    expect(fitted(1450 + beside)).toEqual({ sizes: [100, 900, 50, 400], without: 0 })
    expect(fitted(1449 + beside)).toEqual({ sizes: [100, 900, 50], without: 1 })
    expect(fitted(1000 + (beside * 3) / 4)).toEqual({ sizes: [100, 900], without: 2 })
    expect(fitted(900)).toEqual({ sizes: [], without: 4 })
  })

  test('counts those an archive has and the document no longer does', () => {
    const extras = { images, thumbnailPNG: new Uint8Array(), metaJSON: '' }
    const names = (count: number) => Array.from({ length: count }, (_, at) => `images/${at}`)
    const shared = images.map(({ name }) => name)
    expect(fitArchive(extras, new Set([...shared, ...names(ROOM - 4)]))).toBe(true)
    expect(fitArchive(extras, new Set([...shared, ...names(ROOM - 3)]))).toBe(false)
  })
})
