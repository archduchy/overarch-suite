import { describe, expect, test } from 'bun:test'

import { FigmaAPI } from '@open-pencil/core/figma-api'
import { SceneGraph, type SceneNode } from '@open-pencil/scene-graph'
import { expectDefined } from '@open-pencil/test-support/assert'

import { graphOf } from '#core/figma-api/graph'
import { setRobloxOptions } from '#core/tools/roblox'

function layer(type: SceneNode['type'], fields: Partial<SceneNode> = {}) {
  const figma = new FigmaAPI(new SceneGraph())
  const { id } = graphOf(figma).createNode(type, figma.currentPage.id, {
    name: 'Price',
    width: 100,
    height: 40,
    ...fields
  })
  const now = () => expectDefined(graphOf(figma).getNode(id))
  const set = async (options: object) => setRobloxOptions.execute(figma, { ids: [id], ...options })
  return { set, now }
}

const LONG = 'Buy the golden sword for ninety coins'
const words = () =>
  layer('TEXT', { text: LONG, fontFamily: 'Montserrat', fontWeight: 700, fontSize: 24 })

describe('set_roblox_options', () => {
  test('keeps choices, reads them, and takes them back', async () => {
    const { set, now } = layer('FRAME')
    await set({ sizes: 'offset', anchor: [1, 0], button: true, ui_scale: 2 })
    await set({ button: null })
    expect(await set({})).toEqual({
      layers: [
        { id: now().id, name: 'Price', options: { sizes: 'offset', anchor: [1, 0], ui_scale: 2 } }
      ]
    })
    await set({ sizes: null, anchor: null, ui_scale: null })
    expect(now().pluginData).toEqual([])
  })

  test('shrinks a text into its box, broken as Roblox breaks it', async () => {
    const { set, now } = words()
    await set({ text: 'shrink' })
    const { fontSize, text, textAutoResize } = now()
    expect(fontSize).toBeLessThan(24)
    expect(text.split('\u2028').length).toBeGreaterThan(1)
    expect(text.replaceAll('\u2028', '')).toBe(LONG)
    expect(textAutoResize).toBe('NONE')
    await set({ text: 'shrink' })
    expect(now().fontSize).toBeCloseTo(fontSize, 6)
    await set({ text: null })
    expect(now().text).toBe(LONG)
    expect(now().fontSize).toBeCloseTo(24, 6)
    expect(now().pluginData).toEqual([])
  })

  test('keeps styles on their own words when lines break', async () => {
    const { set, now } = words()
    const start = LONG.indexOf('ninety')
    now().styleRuns = [{ start, length: 6, style: { fontWeight: 900 } }]
    await set({ text: 'fixed' })
    const { text, styleRuns } = now()
    const [run] = styleRuns
    const styled = text.slice(run.start, run.start + run.length)
    expect(styled.replaceAll('\u2028', '')).toBe('ninety')
    await set({ text: 'lines' })
    expect(now().styleRuns).toEqual([{ start, length: 6, style: { fontWeight: 900 } }])
  })

  test.each([
    ['text on a box', layer('FRAME'), { text: 'shrink' }],
    ['limits without shrinking', words(), { least_text: 12 }],
    ['limits that cross', words(), { text: 'shrink', least_text: 30, most_text: 20 }],
    [
      'a slice without a middle',
      layer('FRAME'),
      { slice: { left: 50, top: 0, right: 50, bottom: 0 } }
    ],
    ['a button that scrolls', layer('FRAME', { scrollDirection: 'VERTICAL' }), { button: true }]
  ])('refuses %s and changes nothing', async (_, { set, now }, options) => {
    const before = structuredClone(now())
    await expect(set(options)).rejects.toThrow('Price')
    expect(now()).toEqual(before)
  })
})
