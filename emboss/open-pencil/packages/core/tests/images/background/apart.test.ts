import { describe, expect, test } from 'bun:test'

import { removePlainBackground, takeApart, type RGBAImage } from '#core/images'

const SIZE = 64

/** A disc with a soft edge on a plain ground, as a drawing program writes it. */
function disc(ground: number[], front: number[]): RGBAImage {
  const data = new Uint8ClampedArray(SIZE * SIZE * 4)
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      const part = Math.min(1, Math.max(0, 20 - Math.hypot(x - 31.5, y - 31.5)))
      const at = (y * SIZE + x) * 4
      for (let channel = 0; channel < 3; channel++) {
        data[at + channel] = front[channel] * part + ground[channel] * (1 - part)
      }
      data[at + 3] = 255
    }
  }
  return { data, width: SIZE, height: SIZE }
}

function removedFrom(picture: RGBAImage): RGBAImage {
  const result = removePlainBackground(picture)
  if (result.status !== 'done') throw new Error(result.reason)
  return result.image
}

const pixel = ({ data }: RGBAImage, x: number, y: number) => [
  ...data.subarray((y * SIZE + x) * 4, (y * SIZE + x) * 4 + 4)
]

describe('a removal as colours and a mask', () => {
  test('the mask on the colours gives the removal again, at soft edges too', () => {
    const before = disc([255, 255, 255], [200, 20, 20])
    const result = removedFrom(before)
    const expected = result.data.slice()
    const { colors, mask } = takeApart(before, result)
    if (!colors) throw new Error('The edge kept the color of the ground')
    let soft = 0
    for (let at = 0; at < expected.length; at += 4) {
      const share = mask.data[at]
      expect([mask.data[at + 1], mask.data[at + 2], mask.data[at + 3]]).toEqual([share, share, 255])
      expect(colors.data[at + 3]).toBe(255)
      expect(share).toBe(expected[at + 3])
      if (share > 0) {
        expect([...colors.data.subarray(at, at + 3)]).toEqual([...expected.subarray(at, at + 3)])
      }
      if (share > 0 && share < 255) soft++
    }
    expect(soft).toBeGreaterThan(40)
  })

  test('what went keeps its own colours under the mask', () => {
    const before = disc([240, 250, 255], [200, 20, 20])
    const { colors, mask } = takeApart(before, removedFrom(before))
    expect(pixel(mask, 2, 2)).toEqual([0, 0, 0, 255])
    expect(pixel(colors ?? before, 2, 2)).toEqual([240, 250, 255, 255])
  })

  test('hard edges leave the colours as they were, so the first picture serves', () => {
    const data = new Uint8ClampedArray(SIZE * SIZE * 4).fill(255)
    for (let y = 20; y < 44; y++) {
      for (let x = 20; x < 44; x++) data.set([0, 0, 255, 255], (y * SIZE + x) * 4)
    }
    const before = { data, width: SIZE, height: SIZE }
    const { colors, mask } = takeApart(before, removedFrom(before))
    expect(colors).toBeNull()
    expect(pixel(mask, 30, 30)).toEqual([255, 255, 255, 255])
  })

  test('a picture that was half see-through keeps that apart from its mask', () => {
    const one = (alpha: number) => ({
      data: new Uint8ClampedArray([10, 20, 30, alpha]),
      width: 1,
      height: 1
    })
    const { colors, mask } = takeApart(one(128), one(64))
    expect(colors).toBeNull()
    expect(mask.data[0]).toBe(128)
    expect(takeApart(one(0), one(0)).mask.data[0]).toBe(0)
  })
})
