import { describe, expect, test } from 'bun:test'

import { refineMask, refineReach, refineSettings, refineTile } from '#pixels/cutout/refine'
import { shiftMask } from '#pixels/cutout/shift'
import { featherMask, smoothMask } from '#pixels/mask/feather'
import { Mask } from '#pixels/mask/mask'
import { ellipseMask, rectangleMask } from '#pixels/mask/shapes'
import { keyOf } from '#pixels/tiles'

import { differences, numbers } from '../helpers'

const W = 420
const H = 300
const disc = ellipseMask(W, H, { x0: 110, y0: 50, x1: 330, y1: 250 })

function noise(width: number, height: number, seed = 3): Mask {
  const next = numbers(seed)
  return Mask.fromDense(
    Uint8Array.from({ length: width * height }, () => next() & 255),
    width,
    height
  )
}

describe('moving an edge', () => {
  test('the largest or smallest value within a disc, as a slow search finds it', () => {
    const w = 270
    const h = 30
    const mask = noise(w, h)
    const values = mask.dense()
    const near = (x: number, y: number, reach: number, pick: (a: number, b: number) => number) => {
      let out = values[y * w + x]
      for (let dy = -reach; dy <= reach; dy++) {
        for (let dx = -reach; dx <= reach; dx++) {
          if (dx * dx + dy * dy > reach * reach) continue
          if (x + dx < 0 || y + dy < 0 || x + dx >= w || y + dy >= h) continue
          out = pick(out, values[(y + dy) * w + x + dx])
        }
      }
      return out
    }
    for (const by of [1, 3, 11, -2, -5]) {
      const slow = Uint8Array.from({ length: w * h }, (_, i) =>
        near(i % w, Math.floor(i / w), Math.abs(by), by > 0 ? Math.max : Math.min)
      )
      expect(differences(shiftMask(mask, by).dense(), slow)).toBe(0)
    }
  })

  test('an edge moves by parts of a pixel and keeps its softness', () => {
    const left = rectangleMask(W, H, { x0: 0, y0: 0, x1: 200, y1: H })
    const [more, less] = [shiftMask(left, 1.25), shiftMask(left, -1.25)]
    expect([200, 201, 202].map((x) => more.at(x, 9))).toEqual([255, 64, 0])
    expect([197, 198, 199].map((x) => less.at(x, 9))).toEqual([255, 191, 0])
    const soft = featherMask(left, 6)
    const [out, back] = [shiftMask(soft, 7), shiftMask(soft, -7)]
    for (let x = 150; x < 250; x++) {
      expect(out.at(x, 100)).toBe(soft.at(x - 7, 100))
      expect(back.at(x, 100)).toBe(soft.at(x + 7, 100))
    }
    // The border of the picture is no edge.
    expect(shiftMask(left, -9).at(0, 0)).toBe(255)
    expect(shiftMask(disc, 0)).toBe(disc)
  })
})

describe('refining', () => {
  test('nothing set changes nothing; each step does what it says, in order', () => {
    const mask = noise(W, H)
    expect(refineMask(mask, {}).equals(mask)).toBe(true)
    expect(refineMask(mask, { smooth: 3 }).equals(smoothMask(mask, 3))).toBe(true)
    const three = refineMask(disc, { smooth: 3, shift: 2, feather: 5 })
    expect(three.equals(featherMask(shiftMask(smoothMask(disc, 3), 2), 5))).toBe(true)
    const row = Mask.fromDense(Uint8Array.of(0, 100, 127, 128, 200, 255), 6, 1)
    const steep = refineMask(row, { contrast: 0.5 })
    expect([...steep.dense()]).toEqual([0, 73, 127, 129, 255, 255])
  })

  test('a tile alone has the values of the whole', () => {
    const w = 700
    const h = 620
    const big = ellipseMask(w, h, { x0: 40, y0: 30, x1: 660, y1: 600 })
    const settings = { smooth: 4, shift: -1.5, feather: 2, contrast: 0.3 }
    const whole = refineMask(big, settings)
    const again = new Mask(w, h)
    for (const key of [0, 1, 2].flatMap((y) => [0, 1, 2].map((x) => keyOf(x, y))).reverse()) {
      again.put(key, refineTile(big, settings, key).slice())
    }
    expect(again.equals(whole)).toBe(true)
    expect(refineReach(refineSettings(settings))).toBeLessThan(40)
  })

  test('empty, full and tiny masks', () => {
    const settings = { smooth: 2, shift: 1, feather: 2, contrast: 0.2 }
    expect(refineMask(new Mask(W, H), settings).empty).toBe(true)
    expect(refineMask(Mask.all(W, H), settings).equals(Mask.all(W, H))).toBe(true)
    const dot = Mask.all(1, 1)
    expect(refineMask(dot, { ...settings, shift: -1 }).equals(dot)).toBe(true)
    expect(() => refineMask(disc, { feather: Number.NaN })).toThrow(RangeError)
  })
})
