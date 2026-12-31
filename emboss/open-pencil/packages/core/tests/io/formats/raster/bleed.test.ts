import { describe, expect, test } from 'bun:test'

import { solidFill } from '#core-tests/helpers/figma-api'

import { decodePNG, type TileGrid } from '@open-pencil/pixels'
import { SceneGraph } from '@open-pencil/scene-graph'
import { expectDefined } from '@open-pencil/test-support/assert'

import { exportFigFile, parseFigFile } from '#core/io/formats/fig'
import { rasterFormat } from '#core/io/formats/raster/adapter'

const COLOR = [220, 60, 40]
const SIZE = 64

/** A disc of one colour on nothing, in a see-through frame. */
function disc() {
  const graph = new SceneGraph()
  const page = graph.getPages()[0]
  const frame = graph.createNode('FRAME', page.id, { width: SIZE, height: SIZE, fills: [] })
  graph.createNode('ELLIPSE', frame.id, {
    x: 12,
    y: 12,
    width: 40,
    height: 40,
    fills: [solidFill({ r: COLOR[0] / 255, g: COLOR[1] / 255, b: COLOR[2] / 255, a: 1 })]
  })
  return { graph, frame }
}

async function written(bleedEdges: boolean): Promise<TileGrid> {
  const { graph, frame } = disc()
  const png = expectDefined(rasterFormat('PNG').exportContent, 'export')
  const { data } = await png(
    { graph, target: { scope: 'node', nodeId: frame.id } },
    { format: 'PNG', bleedEdges }
  )
  if (!(data instanceof Uint8Array)) throw new Error('A PNG is bytes')
  return decodePNG(data)
}

/** The most that a channel of the pixels `picked` takes in is off the disc's colour. */
function mostOff(px: Uint8ClampedArray, picked: (alpha: number) => boolean): number {
  let most = 0
  for (let o = 0; o < px.length; o += 4) {
    if (!picked(px[o + 3])) continue
    for (let c = 0; c < 3; c++) most = Math.max(most, Math.abs(px[o + c] - COLOR[c]))
  }
  return most
}

/** `px` at an eighth, each channel by itself, as an engine makes a texture smaller. */
function anEighth(px: Uint8ClampedArray): Uint8ClampedArray {
  const small = new Uint8ClampedArray((SIZE / 8) ** 2 * 4)
  for (let at = 0; at < small.length; at++) {
    const pixel = at >> 2
    const left = (pixel % (SIZE / 8)) * 8
    const top = Math.floor(pixel / (SIZE / 8)) * 8
    let sum = 0
    for (let y = top; y < top + 8; y++)
      for (let x = left; x < left + 8; x++) sum += px[(y * SIZE + x) * 4 + (at & 3)]
    small[at] = sum / 64
  }
  return small
}

describe('a PNG with colour under its see-through edges', () => {
  test('has the shape’s colour under every pixel nobody sees', async () => {
    const plain = (await written(false)).toRgba()
    const bled = (await written(true)).toRgba()
    expect(mostOff(plain, (alpha) => alpha === 0)).toBe(220)
    expect(mostOff(bled, (alpha) => alpha === 0)).toBeLessThanOrEqual(8)
  })

  test('looks the same: every alpha and every colour that shows stay', async () => {
    const plain = (await written(false)).toRgba()
    const bled = (await written(true)).toRgba()
    const seen = (px: Uint8ClampedArray) =>
      Array.from({ length: SIZE * SIZE }, (_, i) =>
        px[i * 4 + 3] === 0 ? [0] : [...px.subarray(i * 4, i * 4 + 4)]
      )
    expect(seen(bled)).toEqual(seen(plain))
  })

  test('shows no dark line when an engine makes it eight times smaller', async () => {
    const visible = (alpha: number) => alpha > 0
    expect(mostOff(anEighth((await written(false)).toRgba()), visible)).toBeGreaterThan(100)
    expect(mostOff(anEighth((await written(true)).toRgba()), visible)).toBeLessThanOrEqual(8)
  })
})

test('the option stays with the layer in a saved file', async () => {
  const { graph, frame } = disc()
  const exportSettings = [{ scale: 1, format: 'png' as const, bleedEdges: true }]
  graph.updateNode(frame.id, { name: 'Coin', exportSettings })
  const bytes = await exportFigFile(graph)
  const reread = await parseFigFile(new Uint8Array(bytes).buffer)
  const coin = [...reread.getAllNodes()].find((node) => node.name === 'Coin')
  expect(coin?.exportSettings).toEqual(exportSettings)
})
