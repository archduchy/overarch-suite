import { describe, expect, test } from 'bun:test'

import {
  brushFor,
  createOpacityDigits,
  defaultPictureSettings,
  gradientStops,
  steppedHardness,
  steppedSize,
  swapColors
} from '@/app/editor/picture-mode/settings'

describe('brush settings', () => {
  test('digits set the opacity: one for tens, two quick ones for a number', () => {
    const digits = createOpacityDigits()
    expect(digits('5', 0)).toBe(0.5)
    expect(digits('0', 5000)).toBe(1)
    expect(digits('4', 10_000)).toBe(0.4)
    expect(digits('5', 10_200)).toBe(0.45)
    // A third digit begins anew instead of joining the last one.
    expect(digits('7', 10_300)).toBe(0.7)
    expect(digits('0', 20_000)).toBe(1)
    expect(digits('0', 20_100)).toBe(0)
  })

  test('size steps grow with the size, and come back the way they went', () => {
    const up = [1]
    while ((up.at(-1) ?? 0) < 400) up.push(steppedSize(up.at(-1) ?? 0, 1))
    const down = [up.at(-1) ?? 0]
    while ((down.at(-1) ?? 0) > 1) down.push(steppedSize(down.at(-1) ?? 0, -1))
    expect(down.reverse()).toEqual(up)
    expect(steppedSize(1, -1)).toBe(1)
    expect(steppedSize(5000, 1)).toBe(5000)
    expect([steppedHardness(0.8, 1), steppedHardness(1, 1), steppedHardness(0, -1)]).toEqual([
      1, 1, 0
    ])
  })

  test('the pencil is always hard, and the eraser takes no blend mode', () => {
    const settings = defaultPictureSettings()
    settings.pencil.hardness = 0.2
    settings.eraser.lockAlpha = true
    settings.eraser.blend = 'MULTIPLY'
    settings.brush.blend = 'MULTIPLY'
    expect(brushFor('pencil', settings)).toMatchObject({ pencil: true, hardness: 1 })
    const eraser = brushFor('eraser', settings)
    expect(eraser.erase).toBe(true)
    expect(eraser.blend).toBeUndefined()
    expect(eraser.lockAlpha).toBeUndefined()
    expect(brushFor('brush', settings).blend).toBe('MULTIPLY')
  })

  test('gradients run between both colors, turned round or fading out', () => {
    const settings = defaultPictureSettings()
    settings.front = [1, 2, 3]
    swapColors(settings)
    expect(settings.back).toEqual([1, 2, 3])
    settings.gradient.reverse = true
    expect(gradientStops(settings)).toEqual([
      { at: 0, color: [1, 2, 3], alpha: 1 },
      { at: 1, color: [255, 255, 255], alpha: 1 }
    ])
    settings.gradient.reverse = false
    settings.gradient.fade = true
    expect(gradientStops(settings)[1]).toEqual({ at: 1, color: [255, 255, 255], alpha: 0 })
  })
})
