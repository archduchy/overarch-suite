import { describe, expect, test } from 'bun:test'

import { drawnWindow } from '#core-tests/helpers/prototype/window'

import { SceneGraph } from '@open-pencil/scene-graph'
import type { Color } from '@open-pencil/scene-graph/primitives'
import type { PrototypeDevice } from '@open-pencil/scene-graph/prototype'
import { expectDefined } from '@open-pencil/test-support/assert'

import {
  createPrototypePlayer,
  DEVICE_GROUPS,
  placePlayed,
  playedDevice,
  shownArea,
  type PlayedView
} from '#core/prototype'

const WINDOW = { width: 400, height: 400 }
const RED = [255, 0, 0]
const BLACK = [0, 0, 0]

/** Draws a red screen on a device and gives the colour at a point of the device's screen. */
function drawn(
  device: PrototypeDevice | null,
  size: { width: number; height: number },
  dpr = 1,
  background: Color | null = null
) {
  const graph = new SceneGraph()
  const page = graph.getPages()[0].id
  const color = { r: 1, g: 0, b: 0, a: 1 }
  const fills = [{ type: 'SOLID' as const, color, opacity: 1, visible: true }]
  const home = graph.createNode('FRAME', page, { x: 50, ...size, fills }).id
  const view: PlayedView = { device: playedDevice(device), sizing: 'FIT', pan: { x: 0, y: 0 } }
  const player = createPrototypePlayer(graph, home, {
    screens: [home],
    openLink: () => undefined,
    visible: (screen) => shownArea(screen, WINDOW, view)
  })
  const pixel = drawnWindow(graph, { ...player.sceneAt(0), view, background }, WINDOW, dpr)
  const { origin: _, ...stage } = shownArea(size, WINDOW, view)
  const place = placePlayed(stage, WINDOW, view)
  return (x: number, y: number) => pixel(place.x + x * place.scale, place.y + y * place.scale)
}
const preset = (presetIdentifier: string, rotation: PrototypeDevice['rotation'] = 'NONE') => ({
  type: 'PRESET' as const,
  presetIdentifier,
  rotation
})
const isGrey = ([r, g, b]: number[]) => r > 0 && Math.abs(r - g) < 20 && Math.abs(g - b) < 20

describe('drawing a device', () => {
  test('puts a bezel around the screen, cuts its corners, and covers it with the camera', () => {
    for (const dpr of [1, 2]) {
      const at = drawn(preset('iphone-16'), { width: 393, height: 3000 }, dpr)
      expect(at(196, 400)).toEqual(RED)
      expect(at(6, 426)).toEqual(RED)
      expect(at(386, 426)).toEqual(RED)
      expect(at(196, 845)).toEqual(RED)
      expect(at(4, 4)).not.toEqual(RED)
      expect(at(389, 848)).not.toEqual(RED)
      expect(isGrey(at(196, 28))).toBe(true)
      expect(isGrey(at(-8, 426))).toBe(true)
      expect(at(-100, 426)).toEqual(BLACK)
    }
  })

  test('turns with the camera to the left', () => {
    const at = drawn(preset('iphone-16', 'CCW_90'), { width: 852, height: 393 })
    expect(isGrey(at(28, 196))).toBe(true)
    expect(at(426, 28)).toEqual(RED)
    expect(at(824, 196)).toEqual(RED)
    expect(at(4, 4)).not.toEqual(RED)
  })

  test('leaves what a smaller screen does not cover black', () => {
    const device = { type: 'CUSTOM', size: { width: 200, height: 300 }, rotation: 'NONE' } as const
    const at = drawn(device, { width: 100, height: 100 })
    expect(at(100, 50)).toEqual(RED)
    expect(at(20, 50)).toEqual(BLACK)
    expect(at(180, 50)).toEqual(BLACK)
    expect(at(100, 200)).toEqual(BLACK)
    expect(isGrey(at(-3, 50))).toBe(true)
  })

  test('has the background around the device and behind a screen that does not fill it', () => {
    const device = { type: 'CUSTOM', size: { width: 200, height: 300 }, rotation: 'NONE' } as const
    const blue = { r: 0, g: 0, b: 1, a: 1 }
    const at = drawn(device, { width: 100, height: 100 }, 1, blue)
    expect(at(100, 50)).toEqual(RED)
    for (const [x, y] of [
      [20, 50],
      [180, 50],
      [100, 200],
      [-60, 150]
    ])
      expect(at(x, y)).toEqual([0, 0, 255])
    expect(isGrey(at(-3, 50))).toBe(true)
    // One that is see-through is over black.
    const half = drawn(device, { width: 100, height: 100 }, 1, { ...blue, a: 0.4 })
    expect(half(100, 200)).toEqual([0, 0, 102])
    expect(half(-60, 150)).toEqual([0, 0, 102])
  })

  test('has the background around a screen without a device', () => {
    const at = drawn(null, { width: 100, height: 100 }, 1, { r: 0, g: 1, b: 0, a: 1 })
    expect(at(50, 50)).toEqual(RED)
    expect(at(-20, 50)).toEqual([0, 255, 0])
    expect(at(50, 120)).toEqual([0, 255, 0])
    expect(drawn(null, { width: 100, height: 100 })(-20, 50)).toEqual(BLACK)
  })

  test('draws every device either way up, and sizes nobody would choose', () => {
    for (const { id } of DEVICE_GROUPS.flatMap(({ presets }) => presets))
      for (const rotation of ['NONE', 'CCW_90'] as const) {
        const device = preset(id, rotation)
        const { width, height } = expectDefined(playedDevice(device)).screen
        const at = drawn(device, { width, height })
        expect([id, rotation, at(width / 2, height / 2)]).toEqual([id, rotation, RED])
      }
    for (const [width, height] of [
      [1, 10_000],
      [1e9, 1],
      [1e9, 1e9]
    ])
      expect(() =>
        drawn({ type: 'CUSTOM', size: { width, height }, rotation: 'CCW_90' }, WINDOW)
      ).not.toThrow()
  })
})
