import { describe, expect, test } from 'bun:test'

import { Composer } from '#pixels/blend/compose'
import { CHANNEL_BLENDS, type ChannelBlend, type PaintBlend } from '#pixels/blend/modes'
import { layerMask } from '#pixels/cutout/layer-mask'
import { LayerStack, type StackLayer } from '#pixels/cutout/stack'
import { Mask } from '#pixels/mask/mask'
import { ellipseMask } from '#pixels/mask/shapes'
import { TileGrid } from '#pixels/tiles'

import { differences, expectSamePixels, photoGrid, plainGrid } from '../helpers'

const W = 300
const H = 40

const mixed = (layers: StackLayer[], width = W, height = H) =>
  new LayerStack(width, height, layers).picture()

/** One pixel per layer, for values worked out by hand. */
const one = (
  ...layers: (Omit<StackLayer, 'content'> & { rgba: [number, number, number, number] })[]
) =>
  mixed(
    layers.map(({ rgba, ...rest }) => ({ ...rest, content: plainGrid(1, 1, rgba) })),
    1,
    1
  ).colorAt(0, 0)

type Pixel = [number, number, number, number]

/** The W3C's formula on multiplied colours, one pixel at a time. */
function slowOver(
  under: Pixel,
  over: Pixel,
  opacity: number,
  blend: ChannelBlend,
  inside: boolean
) {
  const as = over[3] * opacity
  const ab = inside ? 1 : under[3]
  const out: Pixel = [0, 0, 0, as + ab * (1 - as)]
  for (let c = 0; c < 3; c++) {
    const cs = (1 - ab) * over[c] + ab * CHANNEL_BLENDS[blend](under[c], over[c])
    const both = as * cs + (1 - as) * ab * under[c]
    out[c] = out[3] === 0 ? 0 : Math.min(1, Math.max(0, both / out[3]))
  }
  if (inside) out[3] = under[3]
  return out
}

describe('by hand', () => {
  test('one layer alone keeps its exact bytes', () => {
    for (const a of [1, 2, 77, 254, 255]) {
      expect(one({ rgba: [13, 200, 99, a] })).toEqual([13, 200, 99, a])
    }
    const grid = photoGrid(W, H)
    const wanted = grid.toRgba()
    for (let o = 0; o < wanted.length; o += 4) if (wanted[o + 3] === 0) wanted.fill(0, o, o + 4)
    expect(differences(mixed([{ content: grid }]).toRgba(), wanted)).toBe(0)
  })

  test('opacity, blend mode and mask', () => {
    expect(one({ rgba: [0, 0, 0, 255] }, { rgba: [200, 100, 50, 255], opacity: 0.5 })).toEqual([
      100, 50, 25, 255
    ])
    const half = { rgba: [255, 0, 0, 255] as Pixel, blend: 'MULTIPLY' as const }
    expect(one({ rgba: [100, 100, 100, 255] }, half)).toEqual([100, 0, 0, 255])
    const mask = layerMask(Mask.fromDense(Uint8Array.of(51), 1, 1))
    expect(one({ rgba: [9, 9, 9, 255], mask })).toEqual([9, 9, 9, 51])
    expect(one({ rgba: [0, 0, 0, 255] }, { rgba: [255, 255, 255, 255], mask })).toEqual([
      51, 51, 51, 255
    ])
  })

  test('a clipped layer keeps the shape of the one below', () => {
    const red = [255, 0, 0, 255] as Pixel
    const blue = [0, 0, 255, 255] as Pixel
    expect(one({ rgba: [255, 0, 0, 128] }, { rgba: blue, clipped: true })).toEqual([0, 0, 255, 128])
    expect(one({ rgba: [255, 0, 0, 0] }, { rgba: blue, clipped: true })).toEqual([0, 0, 0, 0])
    // Several in a row belong to the same base, and a layer in between ends the row.
    const third = { rgba: [0, 255, 0, 255] as Pixel, clipped: true, opacity: 0.5 }
    expect(one({ rgba: [255, 0, 0, 100] }, { rgba: blue, clipped: true }, third)).toEqual([
      0, 128, 128, 100
    ])
    expect(one({ rgba: red }, { rgba: [0, 0, 0, 0] }, { rgba: blue, clipped: true })).toEqual(red)
    // The lowest layer has nothing to be clipped to.
    expect(one({ rgba: blue, clipped: true })).toEqual(blue)
  })

  test('the base decides for its whole row: hidden, opacity, blend mode', () => {
    const white = [255, 255, 255, 255] as Pixel
    const blue = [0, 0, 255, 255] as Pixel
    const red = [255, 0, 0, 255] as Pixel
    expect(
      one({ rgba: white }, { rgba: red, hidden: true }, { rgba: blue, clipped: true })
    ).toEqual(white)
    expect(
      one({ rgba: white }, { rgba: red, opacity: 0.2 }, { rgba: blue, clipped: true })
    ).toEqual([204, 204, 255, 255])
    expect(
      one(
        { rgba: [100, 100, 100, 255] },
        { rgba: red, blend: 'MULTIPLY' },
        { rgba: blue, clipped: true }
      )
    ).toEqual([0, 0, 100, 255])
    // On a soft edge a clipped layer that multiplies looks as it does in the middle.
    expect(
      one(
        { rgba: [200, 200, 200, 60] },
        { rgba: [51, 51, 51, 255], blend: 'MULTIPLY', clipped: true }
      )
    ).toEqual([40, 40, 40, 60])
  })

  test('a group is mixed by itself first and can be masked and clipped to', () => {
    const inner: StackLayer[] = [
      { content: plainGrid(1, 1, [100, 100, 100, 255]) },
      { content: plainGrid(1, 1, [255, 0, 0, 255]), blend: 'MULTIPLY' }
    ]
    const mask = layerMask(Mask.fromDense(Uint8Array.of(100), 1, 1))
    const over: StackLayer = { content: plainGrid(1, 1, [1, 2, 3, 255]), clipped: true }
    expect(mixed([{ content: inner }], 1, 1).colorAt(0, 0)).toEqual([100, 0, 0, 255])
    expect(mixed([{ content: inner, mask }], 1, 1).colorAt(0, 0)).toEqual([100, 0, 0, 100])
    expect(mixed([{ content: inner, mask }, over], 1, 1).colorAt(0, 0)).toEqual([1, 2, 3, 100])
  })
})

describe('against a slow second way', () => {
  test('six layers with masks, clipping and every simple mode', () => {
    const modes = Object.keys(CHANNEL_BLENDS).filter(
      (mode) => mode !== 'LINEAR_BURN' && mode !== 'LINEAR_DODGE'
    ) as ChannelBlend[]
    const masks = [0, 1].map((i) =>
      ellipseMask(W, H, { x0: i * 90, y0: 0, x1: 210 + i * 90, y1: H })
    )
    for (const [m, blend] of modes.entries()) {
      const layers = [0, 1, 2, 3, 4, 5].map((i) => ({
        content: photoGrid(W, H, i !== 0, 7 + i + m * 10),
        opacity: 1 - i * 0.13,
        blend: i % 2 === 0 ? blend : ('NORMAL' as const),
        mask: i % 3 === 1 ? layerMask(masks[i % 2]) : null,
        clipped: i === 2 || i === 3 || i === 5
      }))
      const fast = mixed(layers).toRgba()
      const bytes = layers.map(({ content }) => content.toRgba())
      const values = layers.map(({ mask }) => mask?.mask.dense())
      let most = 0
      for (let p = 0; p < W * H; p++) {
        const pixel = (i: number): Pixel => {
          const [r, g, b, a] = bytes[i].subarray(p * 4, p * 4 + 4)
          return [r / 255, g / 255, b / 255, (a / 255) * ((values[i]?.[p] ?? 255) / 255)]
        }
        let all: Pixel = [0, 0, 0, 0]
        for (const run of [[0], [1, 2, 3], [4, 5]]) {
          let part = pixel(run[0])
          for (const i of run.slice(1)) {
            part = slowOver(part, pixel(i), layers[i].opacity, layers[i].blend, true)
          }
          all = slowOver(all, part, layers[run[0]].opacity, layers[run[0]].blend, false)
        }
        for (let c = 0; c < 4; c++) most = Math.max(most, Math.abs(all[c] * 255 - fast[p * 4 + c]))
      }
      expect(most).toBeLessThan(0.5001)
    }
  })

  test('two layers in every mode: the bytes the engine paints', () => {
    const modes: PaintBlend[] = ['LINEAR_BURN', 'LINEAR_DODGE', 'HUE', 'SATURATION', 'COLOR']
    for (const blend of [...modes, 'LUMINOSITY', 'SOFT_LIGHT', 'NORMAL'] as PaintBlend[]) {
      for (const clipped of [false, true]) {
        const under = photoGrid(W, H, true, 5)
        const over = photoGrid(W, H, true, 6)
        const wanted = under.toRgba()
        const source = over.toRgba()
        const composer = new Composer({ blend, lockAlpha: clipped })
        for (let o = 0; o < wanted.length; o += 4) {
          composer.put(wanted, o, source[o], source[o + 1], source[o + 2], source[o + 3] / 255)
          if (wanted[o + 3] === 0) wanted.fill(0, o, o + 4)
        }
        const now = mixed([{ content: under }, { content: over, blend, clipped }]).toRgba()
        expect(differences(now, wanted)).toBe(0)
      }
    }
  })
})

describe('tiles', () => {
  test('a tile alone is the tile of the whole, with a soft mask across the border', () => {
    const mask = layerMask(ellipseMask(W, H, { x0: 200, y0: 0, x1: 300, y1: H }), { feather: 9 })
    const layers: StackLayer[] = [
      { content: photoGrid(W, H) },
      { content: photoGrid(W, H, false, 2), mask }
    ]
    const whole = mixed(layers)
    const stack = new LayerStack(W, H, layers)
    const again = new TileGrid(W, H)
    for (const key of [...whole.allKeys()].reverse()) {
      const tile = stack.tile(key)
      if (tile) again.tiles.set(key, tile)
    }
    expectSamePixels(again, whole)
    expect(stack.changedByMask(mask, [whole.allKeys().next().value ?? 0]).size).toBe(2)
  })

  test('nothing gives nothing, and other sizes are refused', () => {
    expect(mixed([]).tiles.size).toBe(0)
    expect(mixed([{ content: new TileGrid(W, H) }, { content: [] }]).tiles.size).toBe(0)
    expect(mixed([{ content: photoGrid(W, H), opacity: 0 }]).tiles.size).toBe(0)
    expect(() => mixed([{ content: new TileGrid(W, H + 1) }])).toThrow(RangeError)
    expect(() => mixed([{ content: new TileGrid(W, H), opacity: 2 }])).toThrow(RangeError)
  })
})
