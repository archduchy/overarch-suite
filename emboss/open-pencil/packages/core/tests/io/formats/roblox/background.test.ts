import { describe, expect, test } from 'bun:test'

import { strFromU8 } from 'fflate'

import { SceneGraph, type SceneNode } from '@open-pencil/scene-graph'
import type { Color } from '@open-pencil/scene-graph/primitives'

import { getCanvasKit } from '#core/canvaskit'
import {
  convertScreen,
  readPictureIds,
  robloxFiles,
  type RobloxExportOptions,
  type RobloxObject,
  type RobloxScreen
} from '#core/io/formats/roblox'
import { isControlName } from '#core/io/formats/roblox/convert/controls'
import { fillerScript } from '#core/io/formats/roblox/file/filler'

import { awkwardDesign, solid } from './awkward'
import { expectPlaces, expectTextFits, lookDifference } from './compare'

const SKY: Color = { r: 0.4, g: 0.7, b: 0.9, a: 1 }
const HILL: Color = { r: 0.2, g: 0.5, b: 0.3, a: 1 }
const INK: Color = { r: 0.1, g: 0.1, b: 0.2, a: 1 }

/** A made-up menu: sky and hills at the back, then what each test puts on it. */
function menu() {
  const graph = new SceneGraph()
  const screen = graph.createNode('FRAME', graph.getPages()[0].id, {
    name: 'Menu',
    width: 800,
    height: 600,
    clipsContent: true,
    fills: [solid(SKY)]
  })
  const shape = (
    name: string,
    [x, y, width, height]: readonly [number, number, number, number],
    more: Partial<SceneNode> = {},
    parent = screen.id
  ) => {
    // Six points make it a drawing Roblox has no object for.
    const node = graph.createNode('POLYGON', parent, { x, y, width, height, ...more })
    graph.updateNode(node.id, { name, pointCount: 6, fills: more.fills ?? [solid(HILL)] })
    return node
  }
  const box = (
    name: string,
    [x, y, width, height]: readonly [number, number, number, number],
    more: Partial<SceneNode> = {},
    type: 'FRAME' | 'RECTANGLE' = 'RECTANGLE',
    parent = screen.id
  ) => graph.createNode(type, parent, { name, x, y, width, height, fills: [solid(HILL)], ...more })
  const words = (text: string, x: number, y: number, parent = screen.id) =>
    graph.createNode('TEXT', parent, {
      name: text,
      text,
      x,
      y,
      width: 120,
      height: 24,
      fontSize: 18,
      fontFamily: 'Inter',
      fills: [solid(INK)]
    })
  shape('Hill left', [-100, 400, 500, 300])
  shape('Hill right', [300, 420, 600, 300])
  return { graph, screen, shape, box, words }
}

const inside = (object: RobloxObject): RobloxObject[] => [
  object,
  ...object.children.flatMap(inside)
]
const namesOf = ({ root }: RobloxScreen) => inside(root).map(({ name }) => name)
const inPicture = ({ notes }: RobloxScreen) =>
  notes.find(({ kind }) => kind === 'in-background')?.layers.map(({ name }) => name)

/** The export with one background picture, checked against the canvas. */
async function withOnePicture(
  graph: SceneGraph,
  screen: SceneNode,
  options: RobloxExportOptions = {}
) {
  // At the design's own size its 800 pixels are a single picture; `tiles.test.ts` has larger ones.
  const made = await convertScreen(graph, screen.id, { ...options, scale: 1, background: 'one' })
  expectPlaces(graph, screen.id, made)
  expectTextFits(made)
  expect(await lookDifference(graph, screen.id, 'one')).toBeLessThan(0.004)
  return made
}

describe('the background as one picture', () => {
  test('takes the scenery and keeps texts, and what stands behind a text, apart', async () => {
    const { graph, screen, box, words } = menu()
    box('Rectangle 7', [300, 200, 200, 56], { cornerRadius: 12 })
    words('Play', 340, 216)
    const made = await withOnePicture(graph, screen)
    expect(made.root.picture?.name).toBe('Background')
    expect(namesOf(made)).toEqual(['Menu', 'Rectangle 7', 'Play'])
    expect(inPicture(made)).toEqual(['Hill left', 'Hill right'])
    expect(made.pictures).toHaveLength(1)
  })

  test('leaves what lies over a kept part in front of it', async () => {
    const { graph, screen, shape, box, words } = menu()
    box('Rectangle 7', [300, 200, 200, 56])
    words('Play', 340, 216)
    shape('Bee', [470, 180, 60, 50])
    shape('Cloud', [20, 20, 160, 60])
    shape('Bee shadow', [500, 190, 60, 50])
    const made = await withOnePicture(graph, screen)
    expect(namesOf(made)).toEqual(['Menu', 'Rectangle 7', 'Play', 'Bee', 'Bee shadow'])
    expect(inPicture(made)).toEqual(['Hill left', 'Hill right', 'Cloud'])
  })

  test('keeps a layer named after a control, or that does something when clicked', async () => {
    const { graph, screen, shape } = menu()
    shape('Settings button', [700, 20, 60, 60])
    const door = shape('Door', [600, 20, 60, 60])
    graph.updateNode(door.id, {
      interactions: [{ id: 'click', trigger: { type: 'ON_CLICK' }, actions: [{ type: 'BACK' }] }]
    })
    const made = await withOnePicture(graph, screen)
    expect(namesOf(made)).toEqual(['Menu', 'Settings button', 'Door'])
  })

  test('takes a panel’s own look and leaves its texts and slots in it', async () => {
    const { graph, screen, shape, box, words } = menu()
    const panel = box('Bag', [80, 60, 640, 420], {}, 'FRAME')
    shape('Buckle', [20, 20, 80, 60], {}, panel.id)
    words('My bag', 200, 20, panel.id)
    box('Slot', [40, 120, 90, 90], {}, 'FRAME', panel.id)
    const made = await withOnePicture(graph, screen)
    expect(namesOf(made)).toEqual(['Menu', 'Bag', 'My bag', 'Slot'])
    expect(made.root.children[0].properties.BackgroundTransparency).toEqual({
      type: 'float',
      value: 1
    })
  })

  test('keeps a see-through or masked group that holds text whole and out of it', async () => {
    const { graph, screen, shape, box, words } = menu()
    const ghost = box('Ghost', [80, 60, 240, 80], { opacity: 0.5 }, 'FRAME')
    shape('Ghost star', [10, 10, 40, 40], {}, ghost.id)
    words('Boo', 80, 20, ghost.id)
    const masked = box('Masked', [400, 60, 240, 80], { fills: [] }, 'FRAME')
    box('Window', [0, 0, 200, 60], { isMask: true }, 'RECTANGLE', masked.id)
    words('Peek', 20, 20, masked.id)
    const made = await withOnePicture(graph, screen)
    expect(namesOf(made)).toEqual(expect.arrayContaining(['Ghost', 'Masked', 'Window']))
    expect(inPicture(made)).toEqual(['Hill left', 'Hill right'])
  })

  test('changes nothing on a screen without scenery', async () => {
    const { graph, screen, words } = menu()
    while (screen.childIds.length > 0) graph.deleteNode(screen.childIds[0])
    words('Hello', 40, 40)
    const [parts, one] = [
      await convertScreen(graph, screen.id),
      await convertScreen(graph, screen.id, { background: 'one' })
    ]
    expect(one).toEqual(parts)
    expect(one.pictures).toHaveLength(0)
  })

  test('holds on a screen with everything that is hard for Roblox', async () => {
    const { graph, frame } = awkwardDesign(await getCanvasKit())
    const texts = (made: RobloxScreen) =>
      inside(made.root).flatMap(({ text }) => (text ? [text.text] : []))
    const before = JSON.stringify([...graph.nodes.values()])
    const parts = await convertScreen(graph, frame.id)
    const one = await convertScreen(graph, frame.id, { background: 'one' })
    expectPlaces(graph, frame.id, one)
    expect(texts(one)).toEqual(texts(parts))
    expect(one.pictures.length).toBeLessThan(parts.pictures.length)
    expect(JSON.stringify([...graph.nodes.values()])).toBe(before)
  })

  test('looks like that screen too', async () => {
    const { graph, frame } = awkwardDesign(await getCanvasKit())
    // Its many thin edges, and nothing else.
    expect(await lookDifference(graph, frame.id, 'one')).toBeLessThan(0.01)
  })

  test('stops when asked to', async () => {
    const { graph, screen } = menu()
    const signal = AbortSignal.abort()
    await expect(convertScreen(graph, screen.id, { signal })).rejects.toThrow('abort')
  })
})

describe('names of controls', () => {
  test.each(['Play button', 'btn_play', 'PlayButton', 'Slot 3', 'Tab/Home', 'Health bar', 'Icon'])(
    '%s is one',
    (name) => expect(isControlName(name)).toBe(true)
  )
  test.each(['Buttons', 'Table', 'Sky', 'Harbor', 'Rectangle 4', 'Tablet', 'Sandbar', ''])(
    '%s is none',
    (name) => expect(isControlName(name)).toBe(false)
  )
})

describe('the script that fills in the pictures', () => {
  const names = ['Background', 'Coin', 'Coin 2', '1', 'Café "sign"']

  test('comes with a screen that has pictures, and is short and plain', async () => {
    const { graph, screen } = menu()
    const made = await convertScreen(graph, screen.id, { background: 'one', scale: 1 })
    const files = robloxFiles(made)
    const script = strFromU8(files['Fill in the pictures.txt'])
    expect(script).toContain('\t["Background"] = "",')
    expect(script).toContain('local screenName = "Menu"')
    // Nothing in it reaches the network or runs other code.
    expect(script).not.toMatch(/HttpService|require|loadstring|InsertService|AssetService/)
    expect(strFromU8(files['Read me.txt'])).toContain('"Fill in the pictures.txt"')
    const filled = robloxFiles(made, new Map([['Background', '123456789']]))
    expect(Object.keys(filled)).not.toContain('Fill in the pictures.txt')
  })

  test('is a list Emboss reads as well, whole and with its numbers', () => {
    const script = fillerScript(
      'Shop',
      names.map((name) => ({ name }))
    )
    expect(script).toContain('["Café \\"sign\\""] = "",')
    expect(readPictureIds(script, names)).toEqual({ ids: new Map(), unmatched: [], missing: names })
    let next = 900_000_000
    const filled = script.replaceAll('] = ""', () => `] = "${++next}"`)
    const { ids, unmatched, missing } = readPictureIds(filled, names)
    expect([...ids]).toEqual(names.map((name, index) => [name, String(900_000_001 + index)]))
    expect([unmatched, missing]).toEqual([[], []])
  })

  test('does not take a number in the name of the screen for a picture’s', () => {
    const script = fillerScript('Coin 123456789', [{ name: 'Coin' }])
    expect(readPictureIds(script, ['Coin'])).toEqual({
      ids: new Map(),
      unmatched: [],
      missing: ['Coin']
    })
  })

  /** The script with every remark and string emptied, read by Luau's own rules for both. */
  const code = (script: string) =>
    script.replace(/--\[\[[^]*?\]\]|--[^\r\n]*|"(?:\\[^]|[^"\\\r\n])*"/g, (part) =>
      part.startsWith('"') ? '""' : '--'
    )

  test.each([
    'He said "go"',
    '"} print("in") local x = {"',
    'ends with a backslash \\',
    '\\" .. print("in") .. \\"',
    ']] print("in") --[[',
    '--[[ a remark',
    'two\nlines\r\nand\rmore',
    'line\u2028and\u2029paragraph',
    'nothing\0here\u0085or\u001b',
    '\u202Etxet\u2066 turned \u200Faround',
    '`{print("in")}`',
    '%d+ %s',
    'long '.repeat(5000),
    'אבג 日本 👩‍👩‍👧'
  ])('keeps the name %j inside its quotes', (name) => {
    const plain = fillerScript('Shop', [{ name: 'Coin' }], new Map([['Coin', '123456789']]))
    const script = fillerScript(name, [{ name }], new Map([[name, name]]))
    expect(code(script)).toBe(code(plain))
    expect(script).not.toMatch(/[\p{Bidi_Control}\u2028\u2029\0]/u)
    expect(script.split('\n')).toHaveLength(plain.split('\n').length)
  })

  test('changes only images, and only in the one screen of that name', () => {
    const script = fillerScript('Shop', [{ name: 'Coin' }])
    expect(script.match(/[\w.]+\.\w+ = /g)).toEqual(['object.Image = '])
    expect(script).toContain('elseif #screens > 1 then')
    const services = [...script.matchAll(/GetService\("(\w+)"\)/g)].map((match) => match[1])
    expect(services).toEqual(['StarterGui'])
  })
})
