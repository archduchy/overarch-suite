import { describe, expect, test } from 'bun:test'

import { areaOf } from '#pixels/trace/contours'
import { traceAreas } from '#pixels/trace/trace'

type RGB = [number, number, number]

const WHITE: RGB = [255, 255, 255]
const BLACK: RGB = [0, 0, 0]
const RED: RGB = [220, 40, 40]
const GRAY: RGB = [128, 128, 128]

const SIZE = 80
/** Samples across a pixel, so that edges are soft. */
const FINE = 4

/** A picture of what `colorOf` says at each place, null for nothing, with soft edges. */
function drawn(colorOf: (x: number, y: number) => RGB | null) {
  const pixels = new Uint8ClampedArray(SIZE * SIZE * 4)
  for (let at = 0; at < SIZE * SIZE; at++) {
    const sum = [0, 0, 0]
    let shown = 0
    for (let part = 0; part < FINE * FINE; part++) {
      const x = (at % SIZE) + ((part % FINE) + 0.5) / FINE
      const y = Math.floor(at / SIZE) + (Math.floor(part / FINE) + 0.5) / FINE
      const color = colorOf(x, y)
      if (!color) continue
      shown++
      for (const [channel, value] of color.entries()) sum[channel] += value
    }
    if (shown > 0)
      pixels.set(
        sum.map((value) => value / shown),
        at * 4
      )
    pixels[at * 4 + 3] = (255 * shown) / FINE ** 2
  }
  return { pixels, width: SIZE, height: SIZE }
}

const from = (x: number, y: number) => Math.hypot(x - 40, y - 40)

describe('tracing a picture', () => {
  test('finds a ring, what is in it, and what is round it', () => {
    const picture = drawn((x, y) => {
      if (from(x, y) < 20) return RED
      return from(x, y) < 24.4 ? BLACK : WHITE
    })
    const layers = traceAreas(picture, { colors: 8, smallest: 8 })
    expect(layers.map(({ color }) => [...color])).toEqual([WHITE, RED, BLACK])
    expect(layers.map(({ background }) => background)).toEqual([true, false, false])
    const [paper, red, ring] = layers.map(({ loops }) => loops.map(areaOf))
    expect(paper).toHaveLength(1)
    // Red comes before the smaller ring, so it reaches under it as far as the ring goes.
    expect(red).toHaveLength(1)
    expect(red[0] / (Math.PI * 24.4 ** 2)).toBeCloseTo(1, 1)
    const [outer, hole] = ring.toSorted((a, b) => b - a)
    expect(Math.sqrt(outer / Math.PI)).toBeCloseTo(24.4, 1)
    expect(Math.sqrt(-hole / Math.PI)).toBeCloseTo(20, 1)
  })

  test('takes the soft edge between two colours for neither a third nor its own', () => {
    const picture = drawn((x, y) => {
      if (x > 60 && y > 60) return GRAY
      return from(x, y) < 18 ? BLACK : WHITE
    })
    const layers = traceAreas(picture, { colors: 8, smallest: 2 })
    expect(layers).toHaveLength(3)
    const gray = layers.find(({ color }) => color[0] > 100 && color[0] < 150)
    expect(gray?.loops).toHaveLength(1)
  })

  test('leaves out what is see-through and puts specks into what is round them', () => {
    const picture = drawn((x, y) => {
      if (from(x, y) > 30) return null
      return Math.hypot(x - 45, y - 45) < 1.5 ? BLACK : RED
    })
    const plain = traceAreas(picture, { colors: 4, smallest: 12 })
    expect(plain).toHaveLength(1)
    expect(plain[0].loops).toHaveLength(1)
    expect(Math.sqrt(areaOf(plain[0].loops[0]) / Math.PI)).toBeCloseTo(30, 1)
    expect(traceAreas(picture, { colors: 4, smallest: 1 })).toHaveLength(2)
  })

  test('keeps to the number of colours it is given', () => {
    const picture = drawn((x) => [x * 3, 255 - x * 3, 80])
    const layers = traceAreas(picture, { colors: 5, smallest: 4 })
    expect(layers.length).toBeGreaterThan(2)
    expect(layers.length).toBeLessThanOrEqual(5)
  })

  test('gives nothing for an empty picture', () => {
    expect(
      traceAreas(
        drawn(() => null),
        { colors: 5, smallest: 4 }
      )
    ).toEqual([])
  })
})
