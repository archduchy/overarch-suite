import { afterAll, describe, expect, test } from 'bun:test'

import { expectRgbaPixels } from '#core-tests/canvas/helpers'
import { squareCommandsBlob } from '#core-tests/helpers/saved-glyphs'

import { SkiaRenderer } from '@open-pencil/core/canvas'
import { getCanvasKit } from '@open-pencil/core/canvaskit'
import { SceneGraph } from '@open-pencil/scene-graph'
import { expectDefined } from '@open-pencil/test-support/assert'
import { registerTestFont } from '@open-pencil/test-support/fonts/bundled'

import { outlineCacheFor } from '#core/canvas/renderer/outline-cache'
import type { RenderOverlays } from '#core/canvas/renderer/skia'

const PAGE = 800
const TILE = 200
/** A pixel darker than this holds a line. Where a view cuts a slanted line shifts its edges less. */
const LINE = 200

/** A family of its own: another file in the same process may have left a stand-in for Inter. */
const FAMILY = 'Outline View Inter'

const ck = await getCanvasKit()
await registerTestFont(FAMILY)

async function rendererOf(size: number) {
  const renderer = new SkiaRenderer(ck, expectDefined(ck.MakeSurface(size, size), 'surface'))
  await renderer.loadFonts()
  Object.assign(renderer, {
    dpr: 1,
    zoom: 1,
    viewportWidth: size,
    viewportHeight: size,
    showRulers: false,
    pageColor: { r: 1, g: 1, b: 1, a: 1 }
  })
  return renderer
}

const whole = await rendererOf(PAGE)
const tile = await rendererOf(TILE)
afterAll(() => {
  whole.destroy()
  tile.destroy()
})

type Overlays = Pick<RenderOverlays, 'outlineView' | 'rotationPreview'>
const OUTLINE: Overlays = { outlineView: { showHidden: false, showBounds: false } }

let sceneVersion = 0

/** What `renderer` shows of the page with its corner at `x`, `y`. */
function draw(renderer: SkiaRenderer, graph: SceneGraph, overlays: Overlays, x = 0, y = 0) {
  renderer.pageId = graph.getPages()[0].id
  renderer.panX = -x
  renderer.panY = -y
  renderer.render(graph, new Set(), overlays, sceneVersion, 'scene')
  const { viewportWidth: width, viewportHeight: height } = renderer
  const snapshot = renderer.surface.makeImageSnapshot()
  const pixels = expectRgbaPixels(
    snapshot.readPixels(0, 0, {
      width,
      height,
      colorType: ck.ColorType.RGBA_8888,
      alphaType: ck.AlphaType.Unpremul,
      colorSpace: ck.ColorSpace.SRGB
    })
  )
  snapshot.delete()
  return pixels
}

/** Counts the line pixels that only one shows: a small view moved over the page, or a large one. */
function differingPixels(graph: SceneGraph, overlays: Overlays) {
  sceneVersion++
  const page = draw(whole, graph, overlays)
  let differing = 0
  let drawn = 0
  for (let y = 0; y < PAGE; y += TILE) {
    for (let x = 0; x < PAGE; x += TILE) {
      const view = draw(tile, graph, overlays, x, y)
      for (let row = 0; row < TILE; row++) {
        for (let column = 0; column < TILE; column++) {
          const seen = view[(row * TILE + column) * 4]
          const expected = page[((y + row) * PAGE + x + column) * 4]
          if (Math.min(seen, expected) < LINE && Math.max(seen, expected) === 255) differing++
          if (expected !== 255) drawn++
        }
      }
    }
  }
  return { differing, drawn: drawn > 0 }
}

/** Layers outline view draws outside their parent's box, or outside their own. */
function strayingPage() {
  const graph = new SceneGraph()
  const page = graph.getPages()[0].id
  const box = { width: 60, height: 40 }
  const small = (x: number, y: number) => ({ x, y, width: 50, height: 50 })

  const open = graph.createNode('FRAME', page, { ...small(20, 20), clipsContent: false })
  graph.createNode('RECTANGLE', open.id, { ...box, x: 250, y: 10 })
  const clipping = graph.createNode('FRAME', page, { ...small(20, 120), clipsContent: true })
  graph.createNode('ELLIPSE', clipping.id, { ...box, x: 230, y: 20 })

  const turned = graph.createNode('FRAME', page, { ...small(420, 300), rotation: 50 })
  const inner = graph.createNode('FRAME', turned.id, { ...small(150, 0), rotation: 20 })
  graph.createNode('STAR', inner.id, { ...box, x: -20, y: 160 })
  graph.createNode('RECTANGLE', inner.id, { ...box, x: 60, y: 60, visible: false })

  const section = graph.createNode('SECTION', page, small(620, 40))
  graph.createNode('RECTANGLE', section.id, { ...box, x: -210, y: 90 })
  const group = graph.createNode('GROUP', page, small(620, 420))
  graph.createNode('RECTANGLE', group.id, { ...small(0, 0), isMask: true })
  graph.createNode('RECTANGLE', group.id, { ...box, x: -220, y: 130 })

  const button = graph.createNode('COMPONENT', page, small(40, 500))
  graph.createNode('RECTANGLE', button.id, { ...box, x: 190, y: 30 })
  const card = graph.createNode('COMPONENT', page, small(40, 600))
  graph.createInstance(button.id, card.id, { x: 100, y: 60, rotation: -30 })
  graph.createInstance(card.id, page, { x: 300, y: 420 })

  graph.createNode('VECTOR', page, {
    ...small(330, 80),
    vectorNetwork: {
      vertices: [
        { x: 0, y: 0 },
        { x: 50, y: 50 }
      ],
      segments: [
        { start: 0, end: 1, tangentStart: { x: 260, y: -90 }, tangentEnd: { x: 220, y: 60 } }
      ],
      regions: []
    }
  })
  graph.createNode('TEXT', page, {
    ...small(180, 380),
    fontFamily: 'Inter',
    fontSize: 30,
    text: 'Longer than its box\nby far\nand lower\ntoo'
  })
  graph.createNode('TEXT', page, {
    ...small(20, 700),
    text: 'x',
    textPathData: {
      network: { vertices: [], segments: [], regions: [] },
      normalizedSize: { x: 50, y: 50 },
      tValue: 0,
      forward: true
    },
    derivedTextGlyphs: [
      { commandsBlob: squareCommandsBlob(), x: 640, y: 40, fontSize: 30, rotation: 1 }
    ]
  })
  return { graph, turned }
}

describe('outline view off screen', () => {
  test('shows each part of the page as the whole page shows it', () => {
    const { graph, turned } = strayingPage()
    const views: Overlays[] = [
      OUTLINE,
      { outlineView: { showHidden: true, showBounds: true } },
      { ...OUTLINE, rotationPreview: { nodeId: turned.id, angle: 170 } },
      OUTLINE
    ]
    for (const view of views) {
      expect(differingPixels(graph, view)).toEqual({ differing: 0, drawn: true })
    }
  })

  test('follows a layer that moves into view inside its parents', () => {
    const graph = new SceneGraph()
    const page = graph.getPages()[0].id
    const frame = graph.createNode('FRAME', page, { x: 1000, width: 50, height: 50 })
    const child = graph.createNode('RECTANGLE', frame.id, { width: 40, height: 40 })
    sceneVersion++
    expect(draw(tile, graph, OUTLINE).every((level) => level === 255)).toBe(true)
    graph.updateNode(child.id, { x: -950, y: 50 })
    sceneVersion++
    expect(draw(tile, graph, OUTLINE).some((level) => level < 200)).toBe(true)
  })

  test('visits no layer inside a frame that is out of view', () => {
    const graph = new SceneGraph()
    const page = graph.getPages()[0].id
    graph.createNode('RECTANGLE', page, { width: 50, height: 50 })
    const away = graph.createNode('FRAME', page, { x: 5000, width: 50, height: 50 })
    for (let index = 0; index < 20; index++) {
      graph.createNode('RECTANGLE', away.id, { x: index, width: 10, height: 10 })
    }
    sceneVersion++
    draw(tile, graph, OUTLINE)
    expect(tile.drawCounts.nodes).toBe(2)
    expect(tile.drawCounts.culled).toBe(1)
  })
})

describe('glyph outlines of outline view', () => {
  function twoTexts() {
    const graph = new SceneGraph()
    const page = graph.getPages()[0].id
    const text = { width: 100, height: 20, fontFamily: FAMILY, text: 'Label' }
    const first = graph.createNode('TEXT', page, text)
    const second = graph.createNode('TEXT', page, { ...text, y: 40 })
    // The first draw loads the face it needs, which outdates every outline once.
    for (let count = 0; count < 2; count++) {
      sceneVersion++
      draw(tile, graph, OUTLINE)
    }
    return { graph, first, second, kept: outlineCacheFor(tile).glyphs }
  }

  test('outlast an edit to another layer, not one to their own text', () => {
    const { graph, first, second, kept } = twoTexts()
    const before = kept.of(tile, first)
    expect(before).toHaveLength(5)

    graph.updateNode(second.id, { text: 'Other' })
    graph.updateNode(first.id, { x: 5 })
    sceneVersion++
    draw(tile, graph, OUTLINE)
    expect(kept.of(tile, first)).toBe(before)

    graph.updateNode(first.id, { text: 'New' })
    sceneVersion++
    draw(tile, graph, OUTLINE)
    expect(kept.of(tile, first)).toHaveLength(3)
    expect(before?.every((path) => path.isDeleted())).toBe(true)
  })

  test('are freed with their layer and when outline view closes', () => {
    const { graph, first, second, kept } = twoTexts()
    expect(kept.size).toBe(2)
    const paths = [first, second].map((node) => kept.of(tile, node) ?? [])

    graph.deleteNode(first.id)
    sceneVersion++
    draw(tile, graph, OUTLINE)
    expect(kept.size).toBe(1)
    expect(paths[0].every((path) => path.isDeleted())).toBe(true)

    sceneVersion++
    draw(tile, graph, {})
    expect(paths[1].every((path) => path.isDeleted())).toBe(true)
  })
})
