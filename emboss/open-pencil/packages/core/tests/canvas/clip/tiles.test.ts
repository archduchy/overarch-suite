import { afterAll, describe, expect, test } from 'bun:test'

import { clip, largestDifference, solid } from '#core-tests/canvas/clip/scenes'
import {
  isPending,
  renderFramesWhile,
  stillController
} from '#core-tests/canvas/renderer/tiles/helpers'

import type { Surface } from '@open-pencil/canvaskit'
import { SkiaRenderer } from '@open-pencil/core/canvas'
import { getCanvasKit } from '@open-pencil/core/canvaskit'
import { SceneGraph, type SceneNode } from '@open-pencil/scene-graph'
import { expectDefined } from '@open-pencil/test-support/assert'

import { RenderChunkIndex } from '#core/canvas/renderer/chunks'

const ck = await getCanvasKit()
const WIDTH = 320
const HEIGHT = 240
const RED = solid(1, 0, 0)
const BLUE = solid(0, 0, 1)

const opened: SkiaRenderer[] = []
afterAll(() => {
  for (const renderer of opened) renderer.destroy()
})

function viewOf(pageId: string) {
  const surface = expectDefined(ck.MakeSurface(WIDTH, HEIGHT))
  const renderer = new SkiaRenderer(ck, surface)
  opened.push(renderer)
  renderer.pageId = pageId
  renderer.pageColor = { r: 1, g: 1, b: 1, a: 1 }
  renderer.viewportWidth = WIDTH
  renderer.viewportHeight = HEIGHT
  renderer.dpr = 1
  renderer.zoom = 1
  renderer.navigationPhase = 'idle'
  return { surface, renderer }
}

function pixelsOn(surface: Surface): Uint8Array {
  surface.flush()
  const image = surface.makeImageSnapshot()
  try {
    const pixels = image.readPixels(0, 0, {
      width: WIDTH,
      height: HEIGHT,
      alphaType: ck.AlphaType.Unpremul,
      colorType: ck.ColorType.RGBA_8888,
      colorSpace: ck.ColorSpace.SRGB
    })
    if (!(pixels instanceof Uint8Array)) throw new Error('The surface could not be read')
    return pixels
  } finally {
    image.delete()
  }
}

/** Layers on the page or in a frame, shown by tiles that hear of every change as the editor's do. */
function scene(inFrame: boolean) {
  const graph = new SceneGraph()
  const pageId = graph.getPages()[0].id
  const parentId = inFrame
    ? graph.createNode('FRAME', pageId, { width: 300, height: 220, fills: [solid(1, 1, 0.8)] }).id
    : pageId
  const add = (changes: Partial<SceneNode>) => graph.createNode('RECTANGLE', parentId, changes)
  const below = add({ x: 200, y: 20, width: 60, height: 60, fills: [RED] })
  const base = add({ x: 20, y: 20, width: 90, height: 70, cornerRadius: 20, fills: [RED] })
  const cover = add({ x: 60, y: 40, width: 200, height: 150, fills: [BLUE], opacity: 0.8 })
  // Enough layers for a frame to be split into a chunk for each.
  for (let i = 0; i < 80; i++) {
    add({ x: 10 + i * 3, y: 200, width: 2, height: 10, fills: [solid(0, 0.5, 0)] })
  }
  const tiled = viewOf(pageId)
  const controller = stillController()
  let generation = 1
  const change = (id: string, isStructure: boolean) => {
    generation++
    tiled.renderer.invalidateNodePicture(id)
    if (isStructure) controller.invalidateStructure(id, graph.getNode(id)?.parentId ?? parentId)
    else controller.invalidateNode(id, graph)
  }
  graph.onNodeEvents({
    updated: (id) => change(id, false),
    created: (node) => change(node.id, true),
    deleted: (id) => change(id, true),
    reordered: (id) => change(id, true)
  })
  /** How far the tiles are from the same document drawn at once. */
  const apart = () => {
    tiled.surface.getCanvas().clear(ck.WHITE)
    const result = renderFramesWhile(
      controller,
      { renderer: tiled.renderer, graph },
      30,
      isPending,
      generation
    )
    expect(result.covered).toBe(true)
    const direct = viewOf(pageId)
    direct.surface.getCanvas().clear(ck.WHITE)
    direct.renderer.renderSceneToCanvas(direct.surface.getCanvas(), graph, pageId)
    const wanted = pixelsOn(direct.surface)
    const shown = pixelsOn(tiled.surface)
    const at = (x: number, y: number) => [
      ...shown.subarray((y * WIDTH + x) * 4, (y * WIDTH + x) * 4 + 3)
    ]
    return {
      most: largestDifference(shown, wanted).most,
      outside: at(240, 150),
      inside: at(90, 60)
    }
  }
  return { graph, pageId, parentId, below, base, cover, apart }
}

const CLIPPED_AWAY = (inFrame: boolean) => (inFrame ? [255, 255, 204] : [255, 255, 255])

describe.each([
  { where: 'on the page', inFrame: false },
  { where: 'in a frame of many layers', inFrame: true }
])('tiles $where', ({ inFrame }) => {
  test('show what drawing at once shows, however the layers come to be clipped', () => {
    const { graph, parentId, below, base, cover, apart } = scene(inFrame)
    const seen = () => {
      const { most, outside } = apart()
      expect(most).toBeLessThanOrEqual(2)
      return outside
    }
    const away = CLIPPED_AWAY(inFrame)
    expect(seen()).not.toEqual(away)
    clip(graph, cover)
    expect(seen()).toEqual(away)
    graph.updateNode(base.id, { width: 60, x: 30 })
    expect(seen()).toEqual(away)
    graph.updateNode(cover.id, { opacity: 0.3 })
    expect(seen()).toEqual(away)

    // Moved to just above another layer, it is clipped to that one.
    graph.insertChildAt(cover.id, parentId, graph.getNode(parentId)?.childIds.indexOf(base.id) ?? 0)
    expect(graph.getNode(parentId)?.childIds.slice(0, 2)).toEqual([below.id, cover.id])
    expect(seen()).toEqual(away)
    // With that layer gone it is the lowest, and whole.
    graph.deleteNode(below.id)
    expect(seen()).not.toEqual(away)
    clip(graph, cover, false)
    expect(seen()).not.toEqual(away)
  })

  test('draw nothing of what is clipped to a hidden layer', () => {
    const { graph, base, cover, apart } = scene(inFrame)
    clip(graph, cover)
    apart()
    graph.updateNode(base.id, { visible: false })
    const { most, inside } = apart()
    expect(most).toBeLessThanOrEqual(1)
    expect(inside).toEqual(CLIPPED_AWAY(inFrame))
    graph.updateNode(base.id, { visible: true })
    expect(apart().inside).not.toEqual(CLIPPED_AWAY(inFrame))
  })
})

test('what is clipped to a layer hidden in the view alone is shown whole', () => {
  const { graph, pageId, base, cover } = scene(false)
  clip(graph, cover)
  const { surface, renderer } = viewOf(pageId)
  const inkAt = (hidden: string[]) => {
    surface.getCanvas().clear(ck.WHITE)
    renderer.renderSceneToCanvas(surface.getCanvas(), graph, pageId, {
      viewHidden: new Set(hidden)
    })
    const pixels = pixelsOn(surface)
    const at = (150 * WIDTH + 240) * 4
    return [...pixels.subarray(at, at + 3)]
  }
  expect(inkAt([])).toEqual([255, 255, 255])
  expect(inkAt([base.id])).toEqual([51, 51, 255])
  expect(inkAt([base.id, cover.id])).toEqual([255, 255, 255])
})

describe('chunks', () => {
  const kinds = (graph: SceneGraph, pageId: string, ids: string[]) => {
    const { index } = RenderChunkIndex.build(graph, pageId)
    try {
      return ids.map((id) =>
        index.getChunksForNode(id).map(({ nodeId, kind }) => ({ nodeId, kind }))
      )
    } finally {
      index.dispose()
    }
  }

  test('a layer on the page and what is clipped to it are one', () => {
    const { graph, pageId, base, cover } = scene(false)
    expect(kinds(graph, pageId, [cover.id])[0].map(({ nodeId }) => nodeId)).toEqual([cover.id])
    clip(graph, cover)
    const [ofBase, ofCover] = kinds(graph, pageId, [base.id, cover.id])
    expect(ofBase.map(({ nodeId }) => nodeId)).toEqual([base.id])
    expect(ofCover.filter(({ nodeId }) => nodeId !== base.id)).toEqual([])
  })

  test('a frame with a clipped layer isn’t split', () => {
    const { graph, pageId, parentId, cover } = scene(true)
    expect(kinds(graph, pageId, [parentId])[0]).toEqual([{ nodeId: parentId, kind: 'self' }])
    clip(graph, cover)
    expect(kinds(graph, pageId, [parentId])[0]).toEqual([{ nodeId: parentId, kind: 'subtree' }])
  })
})
