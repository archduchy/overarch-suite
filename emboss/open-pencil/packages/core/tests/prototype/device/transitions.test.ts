import { describe, expect, test } from 'bun:test'

import { drawnWindow } from '#core-tests/helpers/prototype/window'

import { SceneGraph, type SceneNode } from '@open-pencil/scene-graph'
import type { Color } from '@open-pencil/scene-graph/primitives'
import type {
  PrototypeDevice,
  PrototypeNavigation,
  PrototypeTransitionStyle
} from '@open-pencil/scene-graph/prototype'
import { expectDefined } from '@open-pencil/test-support/assert'

import {
  createPrototypePlayer,
  deviceFrame,
  placePlayed,
  playedDevice,
  shownArea,
  uprightScreen,
  type PlayedView
} from '#core/prototype'

const WINDOW = { width: 300, height: 300 }
const STYLES = [
  'DISSOLVE',
  'SLIDE_FROM_LEFT',
  'SLIDE_FROM_BOTTOM',
  'PUSH_FROM_RIGHT',
  'PUSH_FROM_TOP',
  'MOVE_FROM_TOP',
  'MOVE_FROM_RIGHT',
  'SLIDE_OUT_TO_LEFT',
  'MOVE_OUT_TO_BOTTOM',
  'SMART_ANIMATE'
] as const satisfies readonly PrototypeTransitionStyle[]

const solid = (r: number, g: number, b: number): Partial<SceneNode> => ({
  fills: [{ type: 'SOLID', color: { r, g, b, a: 1 }, opacity: 1, visible: true }]
})

/** Follows a link on a device to a screen `share` as tall; its window before, halfway and after. */
function followed(
  device: PrototypeDevice,
  style: PrototypeTransitionStyle,
  {
    navigation = 'NAVIGATE',
    share = 2,
    background = null
  }: { navigation?: PrototypeNavigation; share?: number; background?: Color | null } = {}
) {
  const graph = new SceneGraph()
  const page = graph.getPages()[0].id
  const played = expectDefined(playedDevice(device))
  const { width, height } = played.screen
  const screen = { width, height: height * 2, clipsContent: false }
  const home = graph.createNode('FRAME', page, { ...screen, ...solid(1, 0, 0) }).id
  const next = graph.createNode('FRAME', page, {
    ...screen,
    ...solid(0, 0, 1),
    x: 9000,
    height: height * share
  }).id
  // The same layer on both, which Smart animate takes past every edge of the screen.
  const mark = { name: 'Mark', width: width * 1.5, height: height / 4, ...solid(0, 1, 0) }
  graph.createNode('RECTANGLE', home, {
    ...mark,
    x: -width,
    y: -height / 8,
    interactions: [
      {
        id: 'go',
        trigger: { type: 'ON_CLICK' },
        actions: [
          {
            type: 'NODE',
            targetId: next,
            navigation,
            transition: { style, duration: 1, easing: { easing: 'LINEAR' } }
          }
        ]
      }
    ]
  })
  graph.createNode('RECTANGLE', next, { ...mark, x: width / 2, y: height * 0.9 })
  const view: PlayedView = { device: played, sizing: 'FIT', pan: { x: 0, y: 0 } }
  const player = createPrototypePlayer(graph, home, {
    screens: [home, next],
    openLink: () => undefined,
    visible: (shown) => shownArea(shown, WINDOW, view)
  })
  const at = (seconds: number) =>
    drawnWindow(graph, { ...player.sceneAt(seconds), view, background }, WINDOW)
  const before = at(0)
  player.pointerDown({ x: width / 4, y: 4 }, 0)
  player.pointerUp({ x: width / 4, y: 4 }, 0)
  const halfway = at(0.5)
  player.tick(2)
  return { played, before, halfway, after: at(2), place: placePlayed(played.screen, WINDOW, view) }
}

/** Compares what is drawn with what was before, off the device's screen and on it. */
function changes({ played, before, halfway, place }: ReturnType<typeof followed>) {
  const { width, height } = played.screen
  const { radius } = deviceFrame(played)
  let outside = 0
  let inside = 0
  for (let y = 0; y < WINDOW.height; y++)
    for (let x = 0; x < WINDOW.width; x++) {
      const changed = halfway(x, y).some((value, index) => value !== before(x, y)[index])
      if (!changed) continue
      // How far the pixel's middle is past the screen's round corners, in window pixels.
      const across = (x + 0.5 - place.x) / place.scale
      const down = (y + 0.5 - place.y) / place.scale
      const dx = Math.max(radius - across, across - (width - radius), 0)
      const dy = Math.max(radius - down, down - (height - radius), 0)
      if ((Math.hypot(dx, dy) - radius) * place.scale > 0.75) outside++
      else inside++
    }
  return { outside, inside }
}

const preset = (
  presetIdentifier: string,
  rotation: PrototypeDevice['rotation'] = 'NONE'
): PrototypeDevice => ({ type: 'PRESET', presetIdentifier, rotation })

describe('a transition halfway on a device', () => {
  for (const device of [
    preset('iphone-16'),
    preset('android-compact', 'CCW_90'),
    preset('APPLE_IPHONE_8_GOLD')
  ])
    test(`stays on the screen of ${device.presetIdentifier} ${device.rotation}`, () => {
      for (const style of STYLES) {
        const { outside, inside } = changes(followed(device, style))
        expect([style, outside]).toEqual([style, 0])
        expect(inside).toBeGreaterThan(500)
      }
    })

  test('stays on the screen while an overlay moves in', () => {
    for (const style of ['MOVE_FROM_LEFT', 'MOVE_FROM_BOTTOM'] as const) {
      const { outside, inside } = changes(
        followed(preset('iphone-16'), style, { navigation: 'OVERLAY' })
      )
      expect([style, outside]).toEqual([style, 0])
      expect(inside).toBeGreaterThan(500)
    }
  })

  test('has both screens beside each other in a push', () => {
    const { halfway, after, played, place } = followed(preset('iphone-16'), 'PUSH_FROM_RIGHT')
    const at = (pixel: typeof halfway, x: number) => {
      const { width, height } = uprightScreen(played)
      return pixel(place.x + width * x * place.scale, place.y + height * 0.5 * place.scale)
    }
    expect(at(halfway, 0.25)).toEqual([255, 0, 0])
    expect(at(halfway, 0.75)).toEqual([0, 0, 255])
    expect(at(after, 0.25)).toEqual([0, 0, 255])
  })
  test('takes the background along behind a screen that does not fill the device', () => {
    const blue = { r: 0, g: 0, b: 1, a: 1 }
    const { halfway, played, place } = followed(preset('iphone-16'), 'SLIDE_FROM_RIGHT', {
      share: 0.5,
      background: blue
    })
    const { width, height } = played.screen
    const at = (x: number, y: number) =>
      halfway(place.x + width * x * place.scale, place.y + height * y * place.scale)
    // Below the arriving screen, which is half as tall as the device, nothing of the last shows.
    expect(at(0.75, 0.8)).toEqual([0, 0, 255])
    expect(at(0.98, 0.8)).toEqual([0, 0, 255])
    // The last one, darkened, is still to its left.
    const [red, green, dark] = at(0.25, 0.8)
    expect(red).toBeGreaterThan(100)
    expect(red).toBeLessThan(255)
    expect([green, dark]).toEqual([0, 0])
  })
})
