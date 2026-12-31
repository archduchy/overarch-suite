import { describe, expect, test } from 'bun:test'

import { compact } from 'es-toolkit/array'

import { SceneGraph, type SceneNode } from '@open-pencil/scene-graph'
import { expectDefined } from '@open-pencil/test-support/assert'

import { getCanvasKit } from '#core/canvaskit'
import { createCanvasKitRasterCodec } from '#core/io/formats/raster'
import { previewScreen, type PreviewOptions } from '#core/io/formats/roblox/preview'
import { robloxDevice } from '#core/io/formats/roblox/preview/device'
import { withRobloxSettings } from '#core/io/formats/roblox/settings'

import { solid } from './awkward'

const NAVY = solid({ r: 0.1, g: 0.12, b: 0.25, a: 1 })
const CORAL = solid({ r: 0.9, g: 0.4, b: 0.3, a: 1 })

function hud(fields: Partial<SceneNode> = {}) {
  const graph = new SceneGraph()
  const screen = graph.createNode('FRAME', graph.getPages()[0].id, {
    name: 'HUD',
    width: 1136,
    height: 640,
    fills: [],
    ...fields
  })
  const add = (type: SceneNode['type'], node: Partial<SceneNode>, holder = screen.id) =>
    graph.createNode(type, holder, { fills: [NAVY], ...node })
  const label = (name: string, box: Partial<SceneNode>, holder = screen.id) =>
    add(
      'TEXT',
      { name, text: name, fontFamily: 'Montserrat', textAutoResize: 'NONE', height: 60, ...box },
      holder
    )
  const findings = async (options: PreviewOptions) => {
    const { devices } = await previewScreen(graph, screen.id, options)
    return devices[0].findings.map(({ problem, name, other }) =>
      compact([problem, name, other?.name]).join(' ')
    )
  }
  return { graph, screen, add, label, findings }
}

const area = (name: string, by: string, upright = false) =>
  expectDefined(robloxDevice(name, upright, true).covered.find((one) => one.by === by)).box

describe('a device as a Roblox game sees it', () => {
  test('keeps a ScreenGui off the camera, the edges, and the top bar', () => {
    expect(robloxDevice('iPhone 17', false, true)).toMatchObject({
      screen: { width: 874, height: 402 },
      safe: { x: 62, y: 58, width: 750, height: 323 }
    })
    expect(robloxDevice('iphone 17', true, true).safe).toEqual({
      x: 0,
      y: 120,
      width: 402,
      height: 720
    })
    expect(robloxDevice('iPhone SE', false, true).safe).toEqual({
      x: 0,
      y: 58,
      width: 568,
      height: 262
    })
  })

  test('has the camera at the left when it lies on its side', () => {
    const upright = area('iPhone 17', 'camera', true)
    const turned = area('iPhone 17', 'camera')
    expect(turned.x).toBeCloseTo(upright.y, 6)
    expect(turned.width).toBeCloseTo(upright.height, 6)
    expect(turned.y + turned.height / 2).toBeCloseTo(201, 6)
  })

  test('has the thumbstick and jump button where Roblox’s player scripts put them', () => {
    expect(area('iPhone SE', 'jump_button')).toEqual({ x: 473, y: 230, width: 70, height: 70 })
    expect(area('iPad mini 8.3', 'jump_button')).toEqual({
      x: 963,
      y: 534,
      width: 120,
      height: 120
    })
    const stick = area('iPhone SE', 'thumbstick')
    expect(stick.width).toBeCloseTo(568 * 0.4, 6)
    expect(stick.y).toBeCloseTo(58 + 262 / 3, 6)
    expect(stick.y + stick.height).toBeCloseTo(320, 6)
  })

  test('has no touch controls on a computer, and is named where it is unknown', () => {
    const covered = robloxDevice('Desktop', false, true).covered.map(({ by }) => by)
    expect(covered).toEqual(['top_bar'])
    expect(() => robloxDevice('Nokia', false, true)).toThrow('iPhone SE')
  })
})

describe('a screen on a device', () => {
  const phone = ['iPhone SE']

  test('names what lies under the bar, the camera, and the thumbs', async () => {
    const { label, add, findings } = hud()
    label('Coins', { x: 500, y: 20, width: 300, fontSize: 40 })
    label('Lives', { x: 10, y: 300, width: 200, fontSize: 40 })
    add('RECTANGLE', { name: 'Jump twice button', x: 960, y: 500, width: 120, height: 100 })
    add('RECTANGLE', { name: 'Hill', x: 300, y: 560, width: 700, height: 80 })
    expect(await findings({ devices: phone, whole: true })).toEqual([
      'top_bar Coins',
      'thumbstick Lives',
      'jump_button Jump twice button'
    ])
    expect(await findings({ devices: phone, whole: true, touchControls: false })).toEqual([
      'top_bar Coins'
    ])
    const [camera] = await findings({ devices: ['iPhone 17'], whole: true, touchControls: false })
    expect(camera).toBe('top_bar Coins')
  })

  test('measures letters on the device, not in the design', async () => {
    const { graph, screen, label } = hud()
    label('Terms', { x: 500, y: 200, width: 300, fontSize: 12 })
    const { devices } = await previewScreen(graph, screen.id, {
      devices: ['iPhone SE', 'TV'],
      whole: true
    })
    const [small] = devices[0].findings
    expect(small).toMatchObject({ problem: 'small_text', name: 'Terms' })
    // Montserrat's TextSize is its line, 1.219 of its letters, on a screen of half the size.
    expect(small.textSize).toBeCloseTo(12 * 1.219 * 0.5, 0)
    expect(devices[1].findings).toEqual([])
  })

  test('finds words on words, but not behind something solid', async () => {
    const { label, add, findings } = hud()
    label('Weapon shop', { x: 500, y: 150, width: 400, fontSize: 48 })
    label('Sale', { x: 600, y: 160, width: 200, fontSize: 48 })
    label('Behind', { x: 500, y: 300, width: 400, fontSize: 48 })
    const card = add('FRAME', { name: 'Card', x: 480, y: 280, width: 440, height: 100 })
    label('Before', { x: 20, y: 20, width: 400, fontSize: 48, fills: [CORAL] }, card.id)
    expect(await findings({ devices: phone, whole: true, touchControls: false })).toEqual([
      'labels_overlap Sale Weapon shop'
    ])
  })

  test('finds what a screen of pixels leaves off a small device, but not what scrolls', async () => {
    const { label, add, findings } = hud({
      pluginData: withRobloxSettings({ pluginData: [] }, { sizes: 'offset', anchor: [0, 0] })
    })
    label('Quit', { x: 900, y: 200, width: 200, fontSize: 40 })
    const list = add('FRAME', {
      name: 'List',
      x: 200,
      y: 100,
      width: 200,
      height: 100,
      clipsContent: true,
      scrollDirection: 'VERTICAL'
    })
    label('Further down', { x: 0, y: 200, width: 200, fontSize: 20 }, list.id)
    expect(await findings({ devices: phone, whole: true, touchControls: false })).toEqual([
      'off_screen Quit'
    ])
  })

  test('is drawn with its pictures, each device below the last', async () => {
    const { graph, screen, add } = hud()
    add('STAR', {
      name: 'Star',
      x: 468,
      y: 220,
      width: 200,
      height: 200,
      pointCount: 5,
      fills: [CORAL]
    })
    const { png } = await previewScreen(graph, screen.id, {
      devices: ['iPhone SE', 'iPhone 17'],
      whole: true
    })
    const image = expectDefined(createCanvasKitRasterCodec(await getCanvasKit()).decode(png))
    expect([image.width, image.height]).toEqual([922, 850])
    const at = (24 + 28 + 160) * image.width + 24 + 284
    const [red, green, blue] = image.data.subarray(at * 4, at * 4 + 3)
    expect([red, green, blue].map((value) => Math.round(value / 25.5))).toEqual([9, 4, 3])
  })
})
