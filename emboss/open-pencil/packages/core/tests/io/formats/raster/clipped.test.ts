import { afterAll, describe, expect, test } from 'bun:test'

import { clip, drawn, largestDifference, pixelsOf, solid } from '#core-tests/canvas/clip/scenes'

import { SkiaRenderer } from '@open-pencil/core/canvas'
import { getCanvasKit } from '@open-pencil/core/canvaskit'
import {
  renderNodesToImage,
  renderThumbnail,
  thumbnailFrame
} from '@open-pencil/core/io/formats/raster'
import { SceneGraph } from '@open-pencil/scene-graph'
import { expectDefined } from '@open-pencil/test-support/assert'

import { exportBounds } from '#core/io/formats/raster/area'

const ck = await getCanvasKit()
const renderer = new SkiaRenderer(ck, expectDefined(ck.MakeSurface(1, 1)))
afterAll(() => renderer.destroy())

const RED = solid(1, 0, 0)
const BLUE = solid(0, 0, 1)
const GREEN = solid(0, 0.6, 0)

/** `below`, a red `base`, and a wide blue `cover` clipped to it, on the page or turned in a frame. */
function scene(place: 'page' | 'frame' | 'open frame' = 'page', isClipped = true) {
  const graph = new SceneGraph()
  const page = graph.getPages()[0].id
  const parentId =
    place === 'page'
      ? page
      : graph.createNode('FRAME', page, {
          x: 15,
          y: 10,
          width: 100,
          height: 80,
          rotation: 20,
          fills: [],
          clipsContent: place === 'frame'
        }).id
  const add = (type: 'RECTANGLE' | 'ELLIPSE', x: number, width: number, fill: typeof RED) =>
    graph.createNode(type, parentId, { x, y: 10, width, height: 40, fills: [fill] })
  const below = add('RECTANGLE', 0, 30, GREEN)
  const base = add('ELLIPSE', 40, 50, RED)
  const cover = add('RECTANGLE', 10, 140, BLUE)
  graph.updateNode(cover.id, { y: 0, height: 60 })
  if (isClipped) clip(graph, cover)
  return { graph, page, parentId, below, base, cover }
}

type Scene = ReturnType<typeof scene>
type Name = 'below' | 'base' | 'cover'
const exported = (from: Scene, names: Name[]) =>
  drawn(
    ck,
    renderer,
    from.graph,
    names.map((name) => from[name].id)
  )

describe('exporting some layers with a clipped one', () => {
  test.each(['page', 'frame', 'open frame'] as const)(
    'with its base it is clipped, in a file as large as the base (%s)',
    (place) => {
      const plain = scene(place)
      plain.graph.updateNode(plain.base.id, { fills: [BLUE] })
      const wanted = exported(plain, ['base'])
      for (const names of [
        ['base', 'cover'],
        ['cover', 'base']
      ] as Name[][]) {
        const got = exported(scene(place), names)
        expect([got.width, got.height]).toEqual([wanted.width, wanted.height])
        expect(largestDifference(got.pixels, wanted.pixels).most).toBeLessThanOrEqual(2)
      }
    }
  )

  test.each(['page', 'frame', 'open frame'] as const)(
    'without its base it is whole, and isn’t clipped to another one there (%s)',
    (place) => {
      for (const names of [['cover'], ['below', 'cover']] as Name[][]) {
        const got = exported(scene(place), names)
        expect(got).toEqual(exported(scene(place, false), names))
        expect(got.width).toBeGreaterThan(90)
      }
    }
  )

  test('the document keeps its flag', () => {
    const from = scene()
    const before = structuredClone(from.cover.pluginData)
    exported(from, ['cover'])
    expect(from.graph.getNode(from.cover.id)?.pluginData).toEqual(before)
    expect(before.length).toBeGreaterThan(0)
  })

  test('boxes alone are those of what isn’t clipped', () => {
    const { graph, base, cover } = scene()
    expect(exportBounds(graph, [base.id, cover.id], true)).toEqual({
      minX: 40,
      minY: 10,
      maxX: 90,
      maxY: 50
    })
  })

  test('a slice shows a clipped layer only where its base is', () => {
    const { graph, page } = scene()
    const slice = (x: number) =>
      graph.createNode('SLICE', page, { x, y: 10, width: 20, height: 40 }).id
    const inkOf = (id: string) => {
      const png = renderNodesToImage(ck, renderer, graph, page, [id], { scale: 1, format: 'PNG' })
      if (!png) return null
      const { pixels } = pixelsOf(ck, png)
      return [...pixels.subarray((20 * 20 + 10) * 4, (20 * 20 + 10) * 4 + 4)]
    }
    expect(inkOf(slice(60))).toEqual([0, 0, 255, 255])
    expect(inkOf(slice(110))).toBeNull()
  })
})

describe('thumbnails', () => {
  const shown = ({ graph, page, ...layers }: Scene, names?: Name[]) => {
    const ids = names?.map((name) => layers[name].id)
    const png = renderThumbnail(ck, renderer, graph, page, 180, 80, 'contain', ids)
    return pixelsOf(ck, expectDefined(png))
  }

  test.each<{ of: string; names?: Name[] }>([
    { of: 'the page' },
    { of: 'the two layers', names: ['base', 'cover'] }
  ])('frame what shows of $of', ({ names }) => {
    const plain = scene()
    plain.graph.updateNode(plain.base.id, { fills: [BLUE] })
    plain.graph.deleteNode(plain.cover.id)
    const wanted = shown(plain, names && ['base'])
    const got = shown(scene(), names)
    expect([got.width, got.height]).toEqual([wanted.width, wanted.height])
    expect(largestDifference(got.pixels, wanted.pixels).most).toBeLessThanOrEqual(2)
  })

  test('of a page are as wide as what isn’t clipped', () => {
    const { graph, page } = scene()
    expect(thumbnailFrame(graph, page, 180, 80)?.bounds).toEqual({
      minX: 0,
      minY: 10,
      maxX: 90,
      maxY: 50
    })
  })
})
