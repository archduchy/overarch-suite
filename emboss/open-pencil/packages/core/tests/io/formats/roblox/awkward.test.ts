import { describe, expect, test } from 'bun:test'

import { strFromU8 } from 'fflate'

import { getCanvasKit } from '#core/canvaskit'
import {
  convertScreen,
  robloxFiles,
  robloxModel,
  type RobloxObject,
  type RobloxScreen
} from '#core/io/formats/roblox'

import { awkwardDesign, AWKWARD_NAME } from './awkward'
import { expectPlaces, expectTextFits, lookDifference } from './compare'
import { readModel } from './studio'

const ck = await getCanvasKit()
const { graph, frame } = awkwardDesign(ck)
const screen = await convertScreen(graph, frame.id)

const all = (object: RobloxObject): RobloxObject[] => [object, ...object.children.flatMap(all)]
const named = (from: RobloxScreen, name: string) =>
  all(from.root).filter((object) => object.name === name)
const layersOf = (from: RobloxScreen, kind: string) =>
  from.notes.find((note) => note.kind === kind)?.layers.map(({ name }) => name)

describe('a screen with everything that is hard for Roblox', () => {
  test('stands where the design has it on two screens, and its text fits', () => {
    expectPlaces(graph, frame.id, screen)
    expectTextFits(screen)
  })

  test('looks as the canvas draws it', async () => {
    expect(await lookDifference(graph, frame.id)).toBeLessThan(0.002)
  })

  test('is real objects where Roblox has them and pictures elsewhere', () => {
    const roles = Object.fromEntries(
      ['Turned', 'Down', 'Round', 'Shadow', 'Inner shadow', 'Outside edge', 'Dot', 'Rule', 'Slope']
        .concat(['Mirrored', 'Slanted fade', 'Multiplied', 'Blurred', 'Spread shadow', 'Dashes'])
        .concat(['Corner piece', 'Star', 'Photo', 'Mask', 'Ghost', 'Styled', 'Spaced', 'Huge'])
        .map((name) => [name, named(screen, name)[0]?.role])
    )
    expect(roles).toEqual({
      Turned: 'box',
      Down: 'box',
      Round: 'box',
      Shadow: 'box',
      'Inner shadow': 'box',
      'Outside edge': 'box',
      Dot: 'box',
      Rule: 'box',
      Slope: 'box',
      Mirrored: 'picture',
      'Slanted fade': 'picture',
      Multiplied: 'picture',
      Blurred: 'picture',
      'Spread shadow': 'picture',
      Dashes: 'picture',
      'Corner piece': 'picture',
      Star: 'picture',
      Photo: 'picture',
      Mask: 'picture',
      Ghost: 'group',
      Styled: 'text',
      Spaced: 'picture',
      Huge: 'picture'
    })
  })

  test('says what became of layers Roblox has no like for', () => {
    expect(layersOf(screen, 'hidden-left-out')).toEqual(['Hidden'])
    expect(layersOf(screen, 'blend-as-picture')).toEqual(['Multiplied'])
    expect(layersOf(screen, 'text-as-picture')).toEqual(['Spaced'])
    expect(layersOf(screen, 'large-text-as-picture')).toEqual(['Huge'])
    expect(screen.swaps).toEqual([{ from: 'Inter', to: 'BuilderSans' }])
  })

  test('tells two layers of one name apart and keeps an empty frame', () => {
    expect(named(screen, 'Twin')).toHaveLength(1)
    expect(named(screen, 'Twin 2')).toHaveLength(1)
    expect(named(screen, 'Empty')[0].children).toEqual([])
  })

  test('has names every file and folder can hold', () => {
    expect(screen.name).toBe(AWKWARD_NAME.replace('\u0001', ''))
    for (const path of Object.keys(robloxFiles(screen)))
      expect(path.replace(/^pictures\//, '')).toMatch(/^[^<>:"/\\|?*\p{Cc}]+$/u)
    const files = screen.pictures.map(({ file }) => file.toLowerCase())
    expect(new Set(files).size).toBe(files.length)
  })

  test('keeps an auto layout that grows and hugs as Roblox lists', () => {
    const [row] = named(screen, 'Row')
    expect(row.list?.items.map(({ className }) => className)).toEqual(['UIListLayout', 'UIPadding'])
    expect(named(screen, 'Grows')[0].modifiers.map(({ className }) => className)).toContain(
      'UIFlexItem'
    )
    expect(named(screen, 'Hugs')[0].list).toBeDefined()
    expect(named(screen, 'Spread')[0].list?.items[0].properties.HorizontalFlex).toEqual({
      type: 'token',
      value: 3
    })
  })

  test('sets several styles in one label', () => {
    const [styled] = named(screen, 'Styled')
    expect(styled.properties.RichText).toEqual({ type: 'bool', value: true })
    expect(styled.properties.Text).toEqual({
      type: 'string',
      value:
        'Plain, <font weight="700">bold</font> &amp; ' +
        '<u><font color="#F27359">&lt;coloured&gt;</font></u>\nsecond line'
    })
  })

  test('puts every text into pictures when asked to', async () => {
    const pictures = await convertScreen(graph, frame.id, { text: 'pictures' })
    expect(all(pictures.root).some(({ role }) => role === 'text')).toBe(false)
    expect(pictures.swaps).toEqual([])
    expect(layersOf(pictures, 'text-as-picture')).toBeUndefined()
  })

  test('writes each picture once and names it on the object that shows it', () => {
    const { gui } = readModel(robloxModel(screen, new Map([['Photo', '123456789']])))
    const images: [string | null, string][] = []
    const visit = (object: typeof gui) => {
      if (object.className === 'ImageLabel')
        images.push([object.picture, object.texts.ImageContent])
      object.children.forEach(visit)
    }
    visit(gui)
    const pictureNames = new Set(screen.pictures.map(({ name }) => name))
    expect(images.length).toBeGreaterThan(8)
    for (const [picture, content] of images) {
      expect(pictureNames.has(picture ?? '')).toBe(true)
      expect(content).toBe(picture === 'Photo' ? 'rbxassetid://123456789' : '')
    }
  })

  test('lists every layer with its place in screen.json', () => {
    const json = JSON.parse(strFromU8(robloxFiles(screen)['screen.json']))
    expect(json.size).toEqual({ width: 900, height: 700 })
    expect(json.pictures).toHaveLength(screen.pictures.length)
    const row = json.layers.find((layer: { name: string }) => layer.name === 'Row')
    expect(row).toMatchObject({
      kind: 'box',
      position: { x: 360, y: 370 },
      size: { width: 500, height: 80 },
      share: { size: { width: 0.5556, height: 0.1143 } }
    })
    expect(row.children.map((layer: { name: string }) => layer.name)).toEqual([
      'First',
      'Grows',
      'Hugs'
    ])
    expect(json.layers.map((layer: { layer: number }) => layer.layer)).toEqual(
      json.layers.map((_: unknown, index: number) => index + 1)
    )
  })
})
