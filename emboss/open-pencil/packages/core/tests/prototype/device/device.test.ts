import { describe, expect, test } from 'bun:test'

import type { PrototypeDevice } from '@open-pencil/scene-graph/prototype'

import {
  DEVICE_GROUPS,
  deviceFrame,
  deviceInsets,
  deviceName,
  deviceShape,
  placePlayed,
  playedDevice,
  shownArea,
  type PlayedDevice,
  type PlayedView
} from '#core/prototype'

const WINDOW = { width: 1000, height: 800 }
const preset = (presetIdentifier: string, change: Partial<PrototypeDevice> = {}) =>
  ({ type: 'PRESET', presetIdentifier, rotation: 'NONE', ...change }) as const
const custom = (width: number, height: number): PrototypeDevice => ({
  type: 'CUSTOM',
  size: { width, height },
  rotation: 'NONE'
})
const view = (device: PlayedView['device'], change: Partial<PlayedView> = {}): PlayedView => ({
  device,
  sizing: 'FIT',
  pan: { x: 0, y: 0 },
  ...change
})
function played(device: PrototypeDevice): PlayedDevice {
  const found = playedDevice(device)
  if (!found) throw new Error('Not played on a device')
  return found
}

describe('the device a page plays on', () => {
  test('is none for Presentation, and for one without a size', () => {
    expect(playedDevice(null)).toBeNull()
    expect(playedDevice({ type: 'PRESENTATION', rotation: 'NONE' })).toBeNull()
    expect(playedDevice(preset('APPLE_SOMETHING_NEW'))).toBeNull()
  })

  test('has the size of its file, or the listed one, and swaps its sides when it is turned', () => {
    expect(played(preset('iphone-16')).screen).toEqual({ width: 393, height: 852 })
    const size = { width: 400, height: 860 }
    expect(played(preset('iphone-16', { size })).screen).toEqual(size)
    expect(played(preset('iphone-16', { size, rotation: 'CCW_90' }))).toEqual({
      screen: { width: 860, height: 400 },
      turned: true,
      shape: 'pill-phone'
    })
  })

  test('looks like what its name says when it is not listed', () => {
    const shapes = {
      APPLE_IPHONE_16_PRO_BLACK: 'pill-phone',
      APPLE_IPHONE_14_PRO_MAX_GOLD: 'pill-phone',
      APPLE_IPHONE_12_BLUE: 'notch-phone',
      APPLE_IPHONE_SE_WHITE: 'button-phone',
      GOOGLE_PIXEL_8: 'hole-phone',
      APPLE_IPAD_AIR: 'tablet',
      APPLE_WATCH_SERIES_9: 'watch',
      MACBOOK_PRO_14: 'laptop',
      SOMETHING: 'plain'
    }
    for (const [name, shape] of Object.entries(shapes))
      expect([name, deviceShape(preset(name))]).toEqual([name, shape as never])
    expect(deviceName(preset('APPLE_IPAD_AIR'))).toBe('Apple Ipad Air')
  })

  test('can be drawn whatever sizes were stored', () => {
    for (const side of [0, -5, Number.NaN, Infinity])
      expect(playedDevice(custom(side, 9))).toBeNull()
    for (const [width, height] of [
      [1e300, 1e300],
      [1e-300, 1e300],
      [1, 1]
    ]) {
      const device = played(custom(width, height))
      const place = placePlayed(device.screen, WINDOW, view(device, { sizing: 'FILL' }))
      for (const value of [...Object.values(place), ...Object.values(deviceInsets(device))])
        expect(Number.isFinite(value)).toBe(true)
      expect(place.scale).toBeGreaterThan(0)
      expect(place.scale).toBeLessThanOrEqual(8)
    }
  })

  test('is unlike any other, and every one has a frame around its whole screen', () => {
    const all = DEVICE_GROUPS.flatMap((group) => group.presets)
    expect(new Set(all.map(({ id }) => id)).size).toBe(all.length)
    expect(new Set(all.map(({ name }) => name)).size).toBe(all.length)
    for (const { id } of all) {
      const insets = deviceInsets(played(preset(id)))
      for (const by of Object.values(insets)) expect(by).toBeGreaterThan(0)
    }
  })
})

describe('placing a device in the window', () => {
  const phone = played(preset('iphone-16'))

  test('fits all of it, whichever way up it is held', () => {
    for (const rotation of ['NONE', 'CCW_90'] as const)
      for (const { id } of DEVICE_GROUPS.flatMap((group) => group.presets)) {
        const device = played(preset(id, { rotation }))
        const { x, y, scale } = placePlayed(device.screen, WINDOW, view(device))
        const { left, top, right, bottom } = deviceInsets(device)
        expect(scale).toBeLessThanOrEqual(1)
        expect(x - left * scale).toBeGreaterThanOrEqual(0)
        expect(y - top * scale).toBeGreaterThanOrEqual(0)
        expect(x + (device.screen.width + right) * scale).toBeLessThanOrEqual(WINDOW.width)
        expect(y + (device.screen.height + bottom) * scale).toBeLessThanOrEqual(WINDOW.height)
      }
  })

  test('turns its frame with it', () => {
    const turned = played(preset('APPLE_IPHONE_8_GOLD', { rotation: 'CCW_90' }))
    const upright = deviceInsets(played(preset('APPLE_IPHONE_8_GOLD')))
    expect(deviceInsets(turned)).toEqual({
      left: upright.top,
      top: upright.right,
      right: upright.bottom,
      bottom: upright.left
    })
    expect(deviceFrame(turned)).toEqual(deviceFrame(played(preset('APPLE_IPHONE_8_GOLD'))))
  })

  test('fills the window, or keeps its size and is moved to what the window cuts off', () => {
    const watch = played(preset('watch-40'))
    const fill = placePlayed(watch.screen, WINDOW, view(watch, { sizing: 'FILL' }))
    expect(fill.scale).toBeGreaterThan(2)
    const actual = placePlayed(phone.screen, WINDOW, view(phone, { sizing: 'ACTUAL' }))
    expect(actual.scale).toBe(1)
    expect(actual.y).toBeLessThan(0)
    const down = view(phone, { sizing: 'ACTUAL', pan: { x: 500, y: 9000 } })
    const moved = placePlayed(phone.screen, WINDOW, down)
    expect(moved.x).toBe(actual.x)
    expect(moved.y).toBeGreaterThan(0)
  })

  test('shows as much of a screen as it holds, a smaller one at its top in the middle', () => {
    const { screen } = phone
    expect(shownArea({ width: 393, height: 3000 }, WINDOW, view(phone))).toEqual({
      ...screen,
      origin: { x: 0, y: 0 }
    })
    expect(shownArea({ width: 293, height: 100 }, WINDOW, view(phone)).origin).toEqual({
      x: -50,
      y: 0
    })
  })
})

describe('placing a screen without a device', () => {
  test('fits it to the width, fills the window, or keeps its size', () => {
    const tall = { width: 500, height: 1200 }
    const of = (sizing: PlayedView['sizing'], screen = tall) => {
      const { origin, ...stage } = shownArea(screen, WINDOW, view(null, { sizing }))
      expect(origin).toBeUndefined()
      return { stage, ...placePlayed(stage, WINDOW, view(null, { sizing })) }
    }
    expect(of('FIT')).toMatchObject({ stage: tall, scale: 800 / 1200 })
    expect(of('FIT_WIDTH')).toEqual({ stage: { width: 500, height: 800 }, x: 250, y: 0, scale: 1 })
    expect(of('FILL', { width: 250, height: 200 })).toMatchObject({ x: 0, y: 0, scale: 4 })
    expect(of('ACTUAL', { width: 3000, height: 2000 })).toEqual({
      stage: WINDOW,
      x: 0,
      y: 0,
      scale: 1
    })
  })
})
