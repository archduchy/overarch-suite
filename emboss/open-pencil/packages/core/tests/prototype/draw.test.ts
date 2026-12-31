import { describe, expect, test } from 'bun:test'

import { SkiaRenderer } from '@open-pencil/core/canvas'
import { getCanvasKit } from '@open-pencil/core/canvaskit'
import { SceneGraph, type SceneNode } from '@open-pencil/scene-graph'
import { withClipToBelow } from '@open-pencil/scene-graph/pictures'
import { expectDefined } from '@open-pencil/test-support/assert'

import { variantSetProps } from '#core/editor/components/variants/set'
import { drawPrototype } from '#core/prototype'
import type { PrototypeSurface } from '#core/prototype'

const ck = await getCanvasKit()
const fill = (r: number, g: number, b: number) => [
  { type: 'SOLID' as const, color: { r, g, b, a: 1 }, opacity: 1, visible: true }
]

/** Draws surfaces in a 200 × 100 window and gives the colour at a point of it. */
function drawn(graph: SceneGraph, surfaces: PrototypeSurface[]) {
  const surface = expectDefined(ck.MakeSurface(200, 100))
  const renderer = new SkiaRenderer(ck, surface)
  Object.assign(renderer, { dpr: 1, viewportWidth: 200, viewportHeight: 100 })
  drawPrototype(renderer, graph, { surfaces })
  const image = surface.makeImageSnapshot()
  const pixels = expectDefined(
    image.readPixels(0, 0, {
      width: 200,
      height: 100,
      colorType: ck.ColorType.RGBA_8888,
      alphaType: ck.AlphaType.Unpremul,
      colorSpace: ck.ColorSpace.SRGB
    })
  )
  image.delete()
  renderer.destroy()
  return (x: number, y: number) =>
    Array.from(pixels.slice((y * 200 + x) * 4, (y * 200 + x) * 4 + 3))
}

describe('drawing a prototype', () => {
  test('fits the screen to the window, scrolls its layers, and dims it under an overlay', () => {
    const graph = new SceneGraph()
    const page = graph.getPages()[0].id
    const screen = graph.createNode('FRAME', page, {
      x: 700,
      width: 50,
      height: 50,
      fills: fill(1, 0, 0)
    }).id
    const block = graph.createNode('RECTANGLE', screen, {
      y: 40,
      width: 50,
      height: 10,
      fills: fill(0, 0, 1)
    }).id
    const overlay = graph.createNode('FRAME', page, {
      x: 900,
      width: 10,
      height: 10,
      fills: fill(0, 1, 0)
    }).id
    const still = { x: 0, y: 0, opacity: 1, dim: 0 }
    const base = { graph, stage: { width: 50, height: 50 }, frame: still, layers: new Map() }
    const at = drawn(graph, [
      {
        ...base,
        id: screen,
        at: { x: 0, y: 0 },
        layers: new Map([[block, { x: 0, y: -40, opacity: 1 }]])
      },
      { ...base, id: overlay, at: { x: 40, y: 40 }, backdrop: { r: 0, g: 0, b: 0, a: 0.5 } }
    ])
    // The 50 px screen keeps its size in the middle of the window, with black around it.
    expect(at(60, 50)).toEqual([0, 0, 0])
    expect(at(80, 50)[0]).toBeCloseTo(128, -1)
    expect(at(80, 30)[2]).toBeCloseTo(128, -1)
    expect(at(80, 72)[0]).toBeCloseTo(128, -1)
    expect(at(120, 70)).toEqual([0, 255, 0])
  })

  /** A frame of 50 px drawn alone, with a green layer kept in place under a blue one. */
  function fixedUnder(frame: Partial<SceneNode>, inPage: boolean, masked = false) {
    const graph = new SceneGraph()
    const page = graph.getPages()[0].id
    const size = { width: 50, height: 50 }
    const screen = graph.createNode('FRAME', page, { ...size, ...(inPage ? frame : {}) }).id
    const parent = inPage ? screen : graph.createNode('FRAME', screen, { ...size, ...frame }).id
    graph.createNode('RECTANGLE', parent, {
      ...size,
      height: 20,
      fills: fill(0, 1, 0),
      scrollBehavior: 'FIXED'
    })
    graph.createNode('RECTANGLE', parent, { ...size, fills: fill(0, 0, 1) })
    if (masked)
      graph.createNode('RECTANGLE', parent, { y: 40, width: 50, height: 10, isMask: true })
    const still = { x: 0, y: 0, opacity: 1, dim: 0 }
    const surface = { graph, stage: size, frame: still, layers: new Map(), at: { x: 0, y: 0 } }
    return drawn(graph, [{ ...surface, id: screen }])(100, 30)
  }

  test('draws the layers a scrolling frame keeps in place over the ones that scroll', () => {
    expect(fixedUnder({ scrollDirection: 'VERTICAL' }, true)).toEqual([0, 255, 0])
    expect(fixedUnder({ scrollDirection: 'VERTICAL' }, false)).toEqual([0, 255, 0])
    // A screen longer than its window scrolls without a direction of its own.
    expect(fixedUnder({}, true)).toEqual([0, 255, 0])
    expect(fixedUnder({ scrollDirection: 'VERTICAL' }, true, true)).toEqual([0, 255, 0])
    // A frame that does not scroll keeps its order.
    expect(fixedUnder({}, false)).toEqual([0, 0, 255])
  })

  test('keeps a layer with the one it is clipped to when that stays in place', () => {
    const graph = new SceneGraph()
    const size = { width: 50, height: 50 }
    const page = graph.getPages()[0].id
    const screen = graph.createNode('FRAME', page, { ...size, scrollDirection: 'VERTICAL' }).id
    const base = { ...size, height: 20, fills: fill(0, 1, 0), scrollBehavior: 'FIXED' as const }
    graph.createNode('RECTANGLE', screen, base)
    const clipped = graph.createNode('RECTANGLE', screen, { ...size, fills: fill(1, 0, 0) })
    graph.updateNode(clipped.id, { pluginData: withClipToBelow(clipped, true) })
    graph.createNode('RECTANGLE', screen, { ...size, fills: fill(0, 0, 1) })
    const still = { x: 0, y: 0, opacity: 1, dim: 0 }
    const surface = { graph, stage: size, frame: still, layers: new Map(), at: { x: 0, y: 0 } }
    const at = drawn(graph, [{ ...surface, id: screen }])
    expect(at(100, 30)).toEqual([255, 0, 0])
    expect(at(100, 60)).toEqual([0, 0, 255])
  })

  /** The colours on a played white screen that holds a set of one green variant. */
  function playedSet(change: (graph: SceneGraph, set: SceneNode, screen: SceneNode) => void) {
    const graph = new SceneGraph()
    const size = { width: 80, height: 80 }
    const screen = graph.createNode('FRAME', graph.getPages()[0].id, {
      ...size,
      fills: fill(1, 1, 1)
    })
    const variant = graph.createNode('COMPONENT', screen.id, {
      x: 30,
      y: 30,
      width: 20,
      height: 20,
      fills: fill(0, 1, 0)
    })
    const set = graph.createNode(
      'COMPONENT_SET',
      screen.id,
      variantSetProps(graph, [variant], screen.id, 'canvas')
    )
    graph.reparentNode(variant.id, set.id)
    change(graph, set, screen)
    const still = { x: 0, y: 0, opacity: 1, dim: 0 }
    const surface = { graph, stage: size, frame: still, layers: new Map(), at: { x: 0, y: 0 } }
    const at = drawn(graph, [{ ...surface, id: screen.id }])
    const colors = new Set<string>()
    for (let x = 60; x < 140; x++) for (let y = 10; y < 90; y++) colors.add(at(x, y).join(','))
    return [...colors].sort()
  }

  test('leaves out what marks layers for whoever edits them', () => {
    const colors = playedSet((graph, _set, screen) => {
      graph.createNode('SLICE', screen.id, { x: 2, y: 2, width: 12, height: 12 })
      graph.updateNode(screen.id, {
        annotations: [{ text: 'Note', properties: [], categoryId: null }],
        guides: [{ id: 'guide', axis: 'x', position: 6 }],
        layoutGrids: [
          {
            pattern: 'GRID',
            visible: true,
            sectionSize: 10,
            color: { r: 1, g: 0, b: 0, a: 1 }
          }
        ]
      })
    })
    expect(colors).toEqual(['0,255,0', '255,255,255'])
  })

  test("keeps a stroke somebody gave a component set, whatever the set's own outline was", () => {
    const colors = playedSet((graph, set) => {
      const [outline] = set.strokes
      graph.updateNode(set.id, {
        strokes: [{ ...outline, color: { r: 1, g: 0, b: 0, a: 1 }, dashPattern: [] }]
      })
    })
    expect(colors).toContain('255,0,0')
  })
})
