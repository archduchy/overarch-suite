import { describe, expect, test } from 'bun:test'

import { SceneGraph, type SceneNode } from '@open-pencil/scene-graph'
import { BLACK } from '@open-pencil/scene-graph/constants'
import { withClipToBelow } from '@open-pencil/scene-graph/pictures'
import type { RobloxSettings } from '@open-pencil/scene-graph/plugin-data'
import { expectDefined } from '@open-pencil/test-support/assert'

import { convertScreen, robloxModel } from '#core/io/formats/roblox'
import { robloxText } from '#core/io/formats/roblox/fitting'
import { withRobloxSettings } from '#core/io/formats/roblox/settings'
import { computeAllLayouts } from '#core/layout'

import { solid } from './awkward'
import { expectPlaces, lookDifference } from './compare'
import { drawnChildren, layOut, modifier, readModel, type StudioObject } from './studio'

const SAND = solid({ r: 0.95, g: 0.85, b: 0.6, a: 1 })
const NAVY = solid({ r: 0.1, g: 0.15, b: 0.4, a: 1 })
const CORAL = solid({ r: 0.95, g: 0.45, b: 0.35, a: 1 })

const settings = (chosen: RobloxSettings) => ({
  pluginData: withRobloxSettings({ pluginData: [] }, chosen)
})

function screen(fields: Partial<SceneNode> = {}) {
  const graph = new SceneGraph()
  const frame = graph.createNode('FRAME', graph.getPages()[0].id, {
    name: 'Shop',
    width: 400,
    height: 300,
    fills: [SAND],
    ...fields
  })
  const add = (type: SceneNode['type'], node: Partial<SceneNode>, holder = frame.id) =>
    graph.createNode(type, holder, { fills: [NAVY], ...node })
  return { graph, frame, add }
}

/** Objects of the file by name, read again as Roblox would. */
async function exported(graph: SceneGraph, id: string) {
  const made = await convertScreen(graph, id)
  const { gui, problems } = readModel(robloxModel(made))
  expect(problems).toEqual([])
  const all = (object: StudioObject): StudioObject[] => [object, ...object.children.flatMap(all)]
  const named = (name: string) =>
    expectDefined(
      all(gui).find((object) => object.name === name),
      name
    )
  return { made, gui, named }
}

describe('a grid', () => {
  const cells = (add: ReturnType<typeof screen>['add'], count: number, holder?: string) => {
    for (let index = 0; index < count; index++)
      add('RECTANGLE', { name: `Cell ${index}`, width: 80, height: 60 }, holder)
  }

  test.each([
    [
      'a wrapped row',
      { layoutMode: 'HORIZONTAL', layoutWrap: 'WRAP', itemSpacing: 12, counterAxisSpacing: 8 }
    ],
    [
      'a wrapped row in the middle',
      {
        layoutMode: 'HORIZONTAL',
        layoutWrap: 'WRAP',
        itemSpacing: 12,
        counterAxisSpacing: 8,
        primaryAxisAlign: 'MAX'
      }
    ]
  ] as const)('is a UIGridLayout for %s', async (_, layout) => {
    const { graph, frame, add } = screen({
      ...layout,
      paddingLeft: 20,
      paddingTop: 16,
      paddingRight: 20,
      paddingBottom: 16,
      primaryAxisSizing: 'FIXED',
      counterAxisSizing: 'FIXED'
    })
    cells(add, 8)
    computeAllLayouts(graph)
    const { made, named } = await exported(graph, frame.id)
    expect(modifier(named('Screen'), 'UIGridLayout')?.numbers.FillDirectionMaxCells).toEqual([4])
    expectPlaces(graph, frame.id, made)
  })

  test('stays apart where the cells differ in size', async () => {
    const { graph, frame, add } = screen({
      layoutMode: 'HORIZONTAL',
      layoutWrap: 'WRAP',
      itemSpacing: 12,
      primaryAxisSizing: 'FIXED',
      counterAxisSizing: 'FIXED'
    })
    cells(add, 5)
    add('RECTANGLE', { name: 'Wide', width: 140, height: 60 })
    computeAllLayouts(graph)
    const { made, named } = await exported(graph, frame.id)
    expect(modifier(named('Screen'), 'UIGridLayout')).toBeUndefined()
    expectPlaces(graph, frame.id, made)
  })
})

describe('a frame that scrolls', () => {
  function shelf(fields: Partial<SceneNode> = {}) {
    const made = screen({ clipsContent: true })
    const list = made.add('FRAME', {
      name: 'Shelf',
      x: 50,
      y: 40,
      width: 300,
      height: 200,
      fills: [CORAL],
      clipsContent: true,
      scrollDirection: 'VERTICAL',
      ...fields
    })
    for (let index = 0; index < 6; index++)
      made.add(
        'RECTANGLE',
        { name: `Row ${index}`, x: 10, y: 10 + index * 70, width: 280, height: 60 },
        list.id
      )
    return { ...made, list }
  }

  test('is a ScrollingFrame that holds what is out of sight', async () => {
    const { graph, frame } = shelf()
    const { made, named } = await exported(graph, frame.id)
    const list = named('Shelf')
    expect(list.className).toBe('ScrollingFrame')
    expect(list.numbers.CanvasSize).toEqual([1, 0, 2.1, 0])
    expect(list.numbers.ScrollingDirection).toEqual([2])
    expect(drawnChildren(list)).toHaveLength(6)
    expectPlaces(graph, frame.id, made)
    expect(await lookDifference(graph, frame.id)).toBeLessThan(0.002)
    expect(graph.getNode(frame.id)?.clipsContent).toBe(true)
  })

  test('draws a picture in it whole, not cut where the frame ends', async () => {
    const { graph, frame, add, list } = shelf()
    add(
      'STAR',
      { name: 'Badge', x: 100, y: 180, width: 60, height: 60, pointCount: 5, fills: [NAVY] },
      list.id
    )
    const { made } = await exported(graph, frame.id)
    const [picture] = made.pictures
    expect(made.pictures).toHaveLength(1)
    expect(picture.height).toBeGreaterThan(100)
  })

  test('keeps a layer that stays in place outside of it', async () => {
    const { graph, frame, add, list } = shelf()
    add(
      'RECTANGLE',
      { name: 'Close', x: 270, y: 0, width: 30, height: 30, scrollBehavior: 'FIXED' },
      list.id
    )
    const { made, named } = await exported(graph, frame.id)
    expect(named('Close').parent?.name).toBe('Screen')
    expectPlaces(graph, frame.id, made)
  })

  test('scrolls what is clipped to a layer with that layer, whether or not it stays itself', async () => {
    const { graph, frame, add, list } = shelf()
    const place = { x: 200, y: 20, width: 60, height: 40 }
    const pluginData = withClipToBelow({ pluginData: [] }, true)
    add('RECTANGLE', { name: 'Shine', ...place, pluginData, scrollBehavior: 'FIXED' }, list.id)
    const { made, named } = await exported(graph, frame.id)
    expect(drawnChildren(named('Shelf'))).toHaveLength(6)
    expect(made.pictures).toHaveLength(1)
    expect(await lookDifference(graph, frame.id)).toBeLessThan(0.002)
  })

  test('lines its rows up in a list the length of its canvas', async () => {
    const { graph, frame } = shelf({
      layoutMode: 'VERTICAL',
      itemSpacing: 10,
      paddingTop: 10,
      paddingBottom: 10,
      paddingLeft: 10,
      paddingRight: 10,
      primaryAxisSizing: 'FIXED',
      counterAxisSizing: 'FIXED'
    })
    computeAllLayouts(graph)
    const { made, named } = await exported(graph, frame.id)
    expect(modifier(named('Shelf'), 'UIListLayout')).toBeDefined()
    expectPlaces(graph, frame.id, made)
  })

  test('lies in a plain frame where it is the whole screen', async () => {
    const { graph, list } = shelf()
    const { made, named } = await exported(graph, list.id)
    expect(named('Screen').className).toBe('Frame')
    expect(named('Shelf').className).toBe('ScreenGui')
    expect(drawnChildren(named('Screen'))[0].className).toBe('ScrollingFrame')
    expectPlaces(graph, list.id, made)
  })
})

describe('chosen settings', () => {
  const inPixels = ([scaleX, , scaleY]: number[]) => scaleX === 0 && scaleY === 0

  function panel(chosen: RobloxSettings, screenFields: Partial<SceneNode> = {}) {
    const made = screen(screenFields)
    const box = made.add('FRAME', {
      name: 'Panel',
      x: 40,
      y: 30,
      width: 240,
      height: 180,
      fills: [CORAL],
      cornerRadius: 12,
      strokes: [{ ...solid(BLACK), type: 'SOLID', weight: 4, align: 'INSIDE' }],
      layoutMode: 'VERTICAL',
      itemSpacing: 10,
      paddingLeft: 20,
      paddingTop: 20,
      paddingRight: 20,
      paddingBottom: 20,
      primaryAxisSizing: 'FIXED',
      counterAxisSizing: 'FIXED',
      ...settings(chosen)
    })
    for (const name of ['One', 'Two', 'Three'])
      made.add('RECTANGLE', { name, width: 200, height: 40, cornerRadius: 8 }, box.id)
    computeAllLayouts(made.graph)
    return { ...made, box }
  }

  test('pixels place and size a layer and all it holds, and look the same', async () => {
    const { graph, frame } = panel({ sizes: 'offset' })
    const { gui, named } = await exported(graph, frame.id)
    const saved = named('Panel')
    expect(saved.numbers.Size).toEqual([0, 240, 0, 180])
    expect(saved.numbers.Position).toEqual([0, 40, 0, 30])
    expect(inPixels(named('Two').numbers.Size)).toBe(true)
    expect(modifier(saved, 'UIListLayout')?.numbers.Padding).toEqual([0, 10])
    expect(modifier(saved, 'UIPadding')?.numbers.PaddingLeft).toEqual([0, 20])
    expect(modifier(saved, 'UICorner')?.numbers.CornerRadius).toEqual([0, 12])
    expect(modifier(saved, 'UIStroke')?.numbers.Thickness).toEqual([4])
    expect(await lookDifference(graph, frame.id)).toBeLessThan(0.002)
    const twice = layOut(gui, 800, 600)
    expect(twice.get(saved)).toMatchObject({ width: 240, height: 180 })
  })

  test('a screen of pixels keeps its size and its corner on every screen', async () => {
    const { graph, frame } = panel({}, settings({ sizes: 'offset', anchor: [1, 0] }))
    const { gui, named } = await exported(graph, frame.id)
    expect(modifier(named('Screen'), 'UIAspectRatioConstraint')).toBeUndefined()
    expect(layOut(gui, 1000, 700).get(named('Screen'))).toEqual({
      x: 600,
      y: 0,
      width: 400,
      height: 300
    })
  })

  test.each(['scale', 'offset'] as const)('a UIScale changes no look with %s', async (sizes) => {
    const { graph, frame } = panel({ uiScale: 2, sizes })
    const { made, gui, named } = await exported(graph, frame.id)
    expect(modifier(named('Panel'), 'UIScale')?.numbers.Scale).toEqual([2])
    const box = layOut(gui, 400, 300).get(named('Two'))
    expect(box?.x).toBeCloseTo(60, 3)
    expect(box?.y).toBeCloseTo(100, 3)
    expect(box?.width).toBeCloseTo(200, 3)
    if (sizes === 'scale') expectPlaces(graph, frame.id, made)
  })

  test('a layer keeps its anchor and its proportions', async () => {
    const { graph, frame } = panel({ anchor: [1, 0.5], keepsRatio: true })
    const { made, named } = await exported(graph, frame.id)
    expect(named('Panel').numbers.AnchorPoint).toEqual([1, 0.5])
    const ratio = modifier(named('Panel'), 'UIAspectRatioConstraint')?.numbers.AspectRatio[0]
    expect(ratio).toBeCloseTo(240 / 180, 4)
    expect(named('Panel').numbers.Position[0]).toBeCloseTo(280 / 400, 4)
    expect(made.root.children).toHaveLength(1)
  })

  test('a button is one, whatever the layer is made of', async () => {
    const { graph, frame, add } = panel({ button: true })
    add('TEXT', { name: 'Skip', x: 10, y: 260, text: 'Skip', ...settings({ button: true }) })
    add('STAR', {
      name: 'Star',
      x: 330,
      y: 230,
      width: 50,
      height: 50,
      pointCount: 5,
      ...settings({ button: true })
    })
    const { named } = await exported(graph, frame.id)
    expect(named('Panel').className).toBe('TextButton')
    expect(named('Panel').texts).toMatchObject({ Text: '', AutoButtonColor: 'false' })
    expect(named('Skip').className).toBe('TextButton')
    expect(named('Skip').texts.Text).toBe('Skip')
    expect(named('Star').className).toBe('ImageButton')
  })

  test('a nine-slice keeps its corners when its box grows', async () => {
    const { graph, frame, add } = screen()
    add('RECTANGLE', {
      name: 'Card',
      x: 40,
      y: 40,
      width: 200,
      height: 120,
      cornerRadius: 20,
      ...settings({ slice: { left: 24, top: 24, right: 24, bottom: 24 } })
    })
    const { made, named } = await exported(graph, frame.id)
    expect(made.pictures).toHaveLength(1)
    expect(named('Card').numbers).toMatchObject({
      ScaleType: [1],
      SliceCenter: [48, 48, 352, 192],
      SliceScale: [0.5]
    })
    expect(await lookDifference(graph, frame.id)).toBeLessThan(0.002)
  })
})

describe('a text Roblox breaks itself', () => {
  async function label(chosen: RobloxSettings, screenFields: Partial<SceneNode> = {}) {
    const { graph, frame, add } = screen(screenFields)
    const node = add('TEXT', {
      name: 'Hint',
      x: 20,
      y: 20,
      width: 200,
      height: 60,
      text: 'Hold the button to open the chest and take what is in it',
      fontFamily: 'Montserrat',
      fontWeight: 700,
      fontSize: 24,
      lineHeight: { value: 30, unit: 'PIXELS' },
      textAlignVertical: 'CENTER',
      textAutoResize: 'NONE',
      ...settings(chosen)
    })
    graph.updateNode(node.id, robloxText(node))
    const { named } = await exported(graph, frame.id)
    return named('Hint')
  }

  test('shrinks to fit between its limits, one label as large as its box', async () => {
    const hint = await label({ text: 'shrink', leastText: 10, mostText: 28 })
    expect(hint.texts).toMatchObject({
      Text: 'Hold the button to open the chest and take what is in it',
      TextScaled: 'true',
      TextWrapped: 'true'
    })
    expect(modifier(hint, 'UITextSizeConstraint')?.numbers).toMatchObject({
      MaxTextSize: [28],
      MinTextSize: [10]
    })
    expect(hint.numbers.Size).toEqual([0.5, 0, 0.2, 0])
  })

  test('keeps one size where that is chosen, before every UIScale round it', async () => {
    const plain = await label({ text: 'fixed' })
    expect(plain.texts.TextScaled).toBe('false')
    const scaled = await label({ text: 'fixed' }, settings({ uiScale: 2 }))
    expect(scaled.numbers.TextSize[0]).toBeCloseTo(plain.numbers.TextSize[0] / 2, 3)
  })
})
