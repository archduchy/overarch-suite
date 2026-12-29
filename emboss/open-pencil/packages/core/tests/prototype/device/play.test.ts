import { describe, expect, test } from 'bun:test'

import { SceneGraph, type SceneNode } from '@open-pencil/scene-graph'
import {
  defaultPrototypeTransition,
  type OverlayPosition,
  type PrototypeDevice
} from '@open-pencil/scene-graph/prototype'
import { expectDefined } from '@open-pencil/test-support/assert'

import { createPrototypePlayer, playedDevice, shownArea } from '#core/prototype'

const DEVICE: PrototypeDevice = {
  type: 'CUSTOM',
  size: { width: 100, height: 200 },
  rotation: 'NONE'
}

/** A screen played on a device of 100 × 200, with a button that opens a 40 × 40 overlay. */
function onDevice(size: Partial<SceneNode>, position: OverlayPosition = 'CENTER') {
  const graph = new SceneGraph()
  const page = graph.getPages()[0].id
  const home = graph.createNode('FRAME', page, { x: 900, width: 100, height: 200, ...size }).id
  const menu = graph.createNode('FRAME', page, {
    width: 40,
    height: 40,
    overlaySettings: { position, closeOnClickOutside: true, background: null }
  }).id
  const add = (props: Partial<SceneNode>) =>
    graph.createNode('RECTANGLE', home, {
      width: 20,
      height: 20,
      interactions: [
        {
          id: 'open',
          trigger: { type: 'ON_CLICK' },
          actions: [
            {
              type: 'NODE',
              targetId: menu,
              navigation: 'OVERLAY',
              transition: { ...defaultPrototypeTransition(), style: 'NONE' }
            }
          ]
        }
      ],
      ...props
    }).id
  let device = playedDevice(DEVICE)
  const player = createPrototypePlayer(graph, home, {
    screens: [home],
    openLink: () => undefined,
    visible: (screen) =>
      shownArea(screen, { width: 100, height: 400 }, { device, sizing: 'FIT', pan: { x: 0, y: 0 } })
  })
  const click = (x: number, y: number) => {
    player.pointerDown({ x, y }, 1)
    return player.pointerUp({ x, y }, 1)
  }
  return { graph, home, add, player, click, hide: () => (device = null) }
}

describe('a prototype on a device', () => {
  test('scrolls a larger screen both ways, no further than its end', () => {
    const { player, add } = onDevice({ width: 150, height: 500 })
    const block = add({ x: 120, y: 450 })
    expect(player.scrollAt({ x: 5, y: 5 }, { x: 900, y: 900 })).toBe(true)
    const [surface] = player.sceneAt(1).surfaces
    expect(surface.stage).toEqual({ width: 100, height: 200 })
    expect(surface.layers.get(block)).toMatchObject({ x: -50, y: -300 })
    expect(player.clickable({ x: 75, y: 155 })).toBe(true)
    expect(player.scrollAt({ x: 5, y: 5 }, { x: 0, y: 1 })).toBe(false)
  })

  test('keeps a fixed layer at the side of the device it is held to', () => {
    const { player, add } = onDevice({ height: 500 })
    const bar = add({
      y: 480,
      width: 100,
      scrollBehavior: 'FIXED',
      verticalConstraint: 'MAX'
    })
    const top = add({ width: 100, scrollBehavior: 'FIXED' })
    const shift = () => player.sceneAt(1).surfaces[0].layers
    expect(shift().get(bar)).toMatchObject({ x: 0, y: -300 })
    expect(shift().has(top)).toBe(false)
    expect(player.clickable({ x: 50, y: 190 })).toBe(true)
    player.scrollAt({ x: 50, y: 100 }, { x: 0, y: 120 })
    expect(shift().get(bar)).toMatchObject({ x: 0, y: -300 })
    expect(player.clickable({ x: 50, y: 190 })).toBe(true)
    expect(player.hotspots().map(({ rect }) => rect)).toContainEqual({
      x: 0,
      y: 180,
      width: 100,
      height: 20
    })
  })

  test('puts a smaller screen at its top in the middle, and overlays against the device', () => {
    const { player, add, click } = onDevice({ width: 60, height: 80 }, 'BOTTOM_RIGHT')
    add({})
    expect(player.sceneAt(1).surfaces[0].at).toEqual({ x: 20, y: 0 })
    expect(click(5, 5)).toBe('played')
    const [, overlay] = player.sceneAt(1).surfaces
    expect(overlay.at).toEqual({ x: 60, y: 160 })
    // Points are from the corner of the screen, 20 px into the device.
    expect(click(45, 165)).toBe('missed')
    expect(player.overlayIds).toHaveLength(1)
    expect(click(35, 165)).toBe('played')
    expect(player.overlayIds).toHaveLength(0)
  })

  test('takes no clicks beside its screen, where more of the design is hidden', () => {
    const { player, add, click } = onDevice({ height: 500 })
    add({ y: 210 })
    expect(player.clickable({ x: 5, y: 215 })).toBe(false)
    expect(click(5, 215)).toBe('missed')
    expect(player.hotspots()).toEqual([])
    player.scrollAt({ x: 5, y: 5 }, { x: 0, y: 100 })
    expect(player.clickable({ x: 5, y: 115 })).toBe(true)
  })

  test('is at rest where the window ends once the device is hidden', () => {
    const { player, add, click, hide } = onDevice({ height: 500 }, 'BOTTOM_LEFT')
    const block = add({ y: 310 })
    player.scrollAt({ x: 5, y: 5 }, { x: 0, y: 900 })
    expect(click(5, 15)).toBe('played')
    expect(player.sceneAt(1).surfaces[1].at).toEqual({ x: 0, y: 160 })
    hide()
    const [screen, overlay] = player.sceneAt(1).surfaces
    expect(screen.stage).toEqual({ width: 100, height: 500 })
    expect(expectDefined(screen.layers.get(block) ?? { x: 0, y: 0 }).y).toBe(0)
    expect(overlay.at).toEqual({ x: 0, y: 460 })
  })
})
