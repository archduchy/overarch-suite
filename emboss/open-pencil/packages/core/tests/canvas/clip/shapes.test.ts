import { afterAll, describe, expect, test } from 'bun:test'

import { clip, drawn, largestDifference, solid } from '#core-tests/canvas/clip/scenes'

import { SkiaRenderer } from '@open-pencil/core/canvas'
import { getCanvasKit } from '@open-pencil/core/canvaskit'
import { SceneGraph, type Effect, type SceneNode } from '@open-pencil/scene-graph'
import { expectDefined } from '@open-pencil/test-support/assert'

import { computeContentBounds } from '#core/canvas/renderer/visual-bounds'
import { absoluteRenderBounds } from '#core/geometry/render-bounds'

const ck = await getCanvasKit()
const renderer = new SkiaRenderer(ck, expectDefined(ck.MakeSurface(1, 1)))
afterAll(() => renderer.destroy())

const RED = solid(1, 0, 0)
const BLUE = solid(0, 0, 1)
const WHITE = solid(1, 1, 1)

const shadow = (changes: Partial<Effect> = {}): Effect => ({
  type: 'DROP_SHADOW',
  color: { r: 0, g: 0, b: 0, a: 0.6 },
  offset: { x: 6, y: 8 },
  radius: 6,
  spread: 0,
  visible: true,
  ...changes
})

/** Puts layers into a frame that cuts off what lies outside it, and draws that frame. */
function look(
  build: (graph: SceneGraph, parentId: string) => void,
  frame: Partial<SceneNode> = {}
) {
  const graph = new SceneGraph()
  const { id } = graph.createNode('FRAME', graph.getPages()[0].id, {
    width: 120,
    height: 100,
    clipsContent: true,
    fills: [WHITE],
    ...frame
  })
  build(graph, id)
  return drawn(ck, renderer, graph, [id]).pixels
}

/** An opaque blue layer over everything, clipped to what is below it. */
function addCover(graph: SceneGraph, parentId: string, isClipped = true): SceneNode {
  const cover = graph.createNode('RECTANGLE', parentId, {
    x: -40,
    y: -40,
    width: 240,
    height: 200,
    fills: [BLUE]
  })
  return isClipped ? clip(graph, cover) : cover
}

describe('an opaque layer clipped to another looks like that one in its color', () => {
  const box = { x: 25, y: 20, width: 60, height: 50 }
  test.each<[string, 'RECTANGLE' | 'ELLIPSE', Partial<SceneNode>]>([
    ['turned', 'RECTANGLE', { rotation: 30 }],
    ['mirrored and round', 'ELLIPSE', { flipX: true, rotation: 15 }],
    ['with round corners', 'RECTANGLE', { cornerRadius: 14 }],
    ['see-through', 'RECTANGLE', { opacity: 0.4, cornerRadius: 14 }],
    ['with a blend mode', 'ELLIPSE', { blendMode: 'MULTIPLY', opacity: 0.7 }],
    ['with a shadow', 'RECTANGLE', { effects: [shadow()] }],
    ['see-through with a shadow', 'ELLIPSE', { opacity: 0.5, effects: [shadow()] }],
    ['with a blur', 'RECTANGLE', { effects: [{ ...shadow(), type: 'LAYER_BLUR', radius: 8 }] }]
  ])('%s', (_, type, changes) => {
    const clipped = look((graph, parentId) => {
      graph.createNode(type, parentId, { ...box, fills: [RED], ...changes })
      addCover(graph, parentId)
    })
    const blue = look((graph, parentId) => {
      graph.createNode(type, parentId, { ...box, fills: [BLUE], ...changes })
    })
    expect(largestDifference(clipped, blue).most).toBeLessThanOrEqual(2)
  })

  test('a frame with layers in it, with all of them', () => {
    const frameWith = (
      graph: SceneGraph,
      parentId: string,
      first: typeof RED,
      second: typeof RED
    ) => {
      const base = graph.createNode('FRAME', parentId, { ...box, fills: [], clipsContent: false })
      graph.createNode('RECTANGLE', base.id, { width: 20, height: 20, fills: [first] })
      graph.createNode('ELLIPSE', base.id, { x: 30, y: 20, width: 40, height: 25, fills: [second] })
    }
    const clipped = look((graph, parentId) => {
      frameWith(graph, parentId, RED, solid(0, 1, 0))
      addCover(graph, parentId)
    })
    const blue = look((graph, parentId) => frameWith(graph, parentId, BLUE, BLUE))
    expect(largestDifference(clipped, blue).most).toBeLessThanOrEqual(2)
  })

  test('in the shadow of the container', () => {
    const cast = { fills: [], clipsContent: false, effects: [shadow({ offset: { x: 0, y: 20 } })] }
    const inGroup = (graph: SceneGraph, parentId: string) =>
      graph.createNode('FRAME', parentId, { width: 100, height: 60, ...cast }).id
    const clipped = look((graph, parentId) => {
      const id = inGroup(graph, parentId)
      graph.createNode('ELLIPSE', id, { ...box, fills: [RED] })
      addCover(graph, id)
    })
    const blue = look((graph, parentId) => {
      graph.createNode('ELLIPSE', inGroup(graph, parentId), { ...box, fills: [BLUE] })
    })
    expect(largestDifference(clipped, blue).most).toBeLessThanOrEqual(2)
  })
})

describe('where a clip run ends', () => {
  test('a shown mask is no base: what is above it is masked and not clipped', () => {
    const build = (isClipped: boolean) => (graph: SceneGraph, parentId: string) => {
      graph.createNode('RECTANGLE', parentId, { width: 20, height: 20, fills: [RED] })
      graph.createNode('ELLIPSE', parentId, {
        x: 30,
        width: 50,
        height: 50,
        fills: [RED],
        isMask: true
      })
      addCover(graph, parentId, isClipped)
    }
    expect(look(build(true))).toEqual(look(build(false)))
  })

  test('a layer above the clipped ones isn’t clipped, and lies over them', () => {
    const clipped = look((graph, parentId) => {
      graph.createNode('RECTANGLE', parentId, { width: 40, height: 40, fills: [RED] })
      addCover(graph, parentId)
      graph.createNode('RECTANGLE', parentId, { x: 20, width: 60, height: 20, fills: [RED] })
    })
    const plain = look((graph, parentId) => {
      graph.createNode('RECTANGLE', parentId, { width: 40, height: 40, fills: [BLUE] })
      graph.createNode('RECTANGLE', parentId, { x: 20, width: 60, height: 20, fills: [RED] })
    })
    expect(largestDifference(clipped, plain).most).toBeLessThanOrEqual(1)
  })
})

describe('on the page', () => {
  function onPage() {
    const graph = new SceneGraph()
    const page = graph.getPages()[0].id
    const base = graph.createNode('ELLIPSE', page, { width: 60, height: 40, fills: [RED] })
    const cover = addCover(graph, page)
    return { graph, page, base, cover }
  }

  test('layers are clipped as in a group, and cover what their base covers', () => {
    const { graph, base, cover } = onPage()
    expect(computeContentBounds(graph, [base.id, cover.id])).toEqual(
      computeContentBounds(graph, [base.id])
    )
    expect(computeContentBounds(graph, [cover.id])?.minX).toBe(-40)
    const plain = new SceneGraph()
    const blue = plain.createNode('ELLIPSE', plain.getPages()[0].id, {
      width: 60,
      height: 40,
      fills: [BLUE]
    })
    const clipped = drawn(ck, renderer, graph, [base.id, cover.id])
    const wanted = drawn(ck, renderer, plain, [blue.id])
    expect([clipped.width, clipped.height]).toEqual([wanted.width, wanted.height])
    expect(largestDifference(clipped.pixels, wanted.pixels).most).toBeLessThanOrEqual(1)
  })

  test('a group is as large as what isn’t clipped in it', () => {
    const { graph, page } = onPage()
    const group = graph.createNode('GROUP', page, { width: 60, height: 40 })
    graph.createNode('RECTANGLE', group.id, { width: 60, height: 40, fills: [RED] })
    const cover = addCover(graph, group.id)
    const wide = { minX: 0, minY: 0, maxX: 60, maxY: 40 }
    expect(absoluteRenderBounds(graph, group)).toEqual(wide)
    clip(graph, cover, false)
    expect(absoluteRenderBounds(graph, group)).toEqual({
      minX: -40,
      minY: -40,
      maxX: 200,
      maxY: 160
    })
  })
})
