import { beforeAll, describe, expect, test } from 'bun:test'

import { loadInterRegular } from '#core-tests/helpers/flatten'

import { SkiaRenderer } from '@open-pencil/core/canvas'
import { getCanvasKit } from '@open-pencil/core/canvaskit'
import { SceneGraph, type SceneNode, type Stroke } from '@open-pencil/scene-graph'
import { expectDefined } from '@open-pencil/test-support/assert'

const ck = await getCanvasKit()
const SIZE = 80
const RED = { r: 1, g: 0, b: 0, a: 1 }
const BLACK = { r: 0, g: 0, b: 0, a: 1 }

beforeAll(loadInterRegular)

/** What a text made by script draws: its pixels in each of its two paints, and where they reach. */
async function draw(align: Stroke['align'] | null, props: Partial<SceneNode> = {}) {
  const graph = new SceneGraph()
  const page = expectDefined(graph.getPages()[0], 'page')
  graph.createNode('TEXT', page.id, {
    x: 10,
    y: 0,
    width: 60,
    height: 80,
    text: 'I',
    fontFamily: 'Inter',
    fontWeight: 400,
    fontSize: 60,
    textAlignHorizontal: 'CENTER',
    fills: [{ type: 'SOLID', color: RED, opacity: 1, visible: true }],
    strokes: align
      ? [{ type: 'SOLID', color: BLACK, opacity: 1, visible: true, weight: 4, align }]
      : [],
    ...props
  })
  const surface = expectDefined(ck.MakeSurface(SIZE, SIZE), 'surface')
  const renderer = new SkiaRenderer(ck, surface)
  try {
    await renderer.loadFonts()
    renderer.pageId = page.id
    renderer.renderSceneToCanvas(surface.getCanvas(), graph, page.id)
    surface.flush()
    const image = surface.makeImageSnapshot()
    const pixels = expectDefined(
      image.readPixels(0, 0, {
        width: SIZE,
        height: SIZE,
        colorType: ck.ColorType.RGBA_8888,
        alphaType: ck.AlphaType.Unpremul,
        colorSpace: ck.ColorSpace.SRGB
      }),
      'pixels'
    )
    image.delete()
    const seen = { red: 0, black: 0, left: SIZE, right: 0 }
    for (let index = 0; index < pixels.length; index += 4) {
      const [r, g, b, a] = pixels.slice(index, index + 4)
      if (a < 200 || g > 80 || b > 80) continue
      if (r > 200) seen.red++
      else if (r < 60) seen.black++
      const x = (index / 4) % SIZE
      seen.left = Math.min(seen.left, x)
      seen.right = Math.max(seen.right, x)
    }
    return seen
  } finally {
    renderer.destroy()
  }
}

describe('a stroke on text made without saved stroke outlines', () => {
  test('outside, it runs round the letters and leaves them in their fill', async () => {
    const plain = await draw(null)
    const outlined = await draw('OUTSIDE')
    expect(plain.red).toBeGreaterThan(100)
    expect(outlined.red).toBeGreaterThanOrEqual(plain.red * 0.9)
    expect(outlined.black).toBeGreaterThan(100)
    // The letter is a narrow bar in the middle, nowhere near the box's sides at 10 and 70.
    expect(outlined.left).toBeGreaterThan(25)
    expect(outlined.right).toBeLessThan(55)
  })

  test('centred, it takes half its weight from the letters', async () => {
    const outlined = await draw('CENTER')
    const outside = await draw('OUTSIDE')
    expect(outlined.red).toBeLessThan(outside.red)
    expect(outlined.left).toBeGreaterThan(outside.left)
  })

  test('inside, it stays in the letters', async () => {
    const plain = await draw(null)
    const inside = await draw('INSIDE')
    expect(inside.black).toBeGreaterThan(50)
    expect(inside.left).toBeGreaterThanOrEqual(plain.left - 1)
    expect(inside.right).toBeLessThanOrEqual(plain.right + 1)
  })

  test('without letters to follow, it draws nothing rather than the box', async () => {
    const { black, red } = await draw('INSIDE', { fontFamily: 'No Such Family' })
    expect({ black, red }).toEqual({ black: 0, red: 0 })
  })
})
