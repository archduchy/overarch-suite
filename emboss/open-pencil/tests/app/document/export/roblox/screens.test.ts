import { beforeEach, describe, expect, test } from 'bun:test'

import { SceneGraph } from '@open-pencil/scene-graph'

import { screenChoices } from '@/app/document/export/roblox/screens'

let graph: SceneGraph
let page: string

beforeEach(() => {
  graph = new SceneGraph()
  page = graph.getPages()[0].id
})

const frame = (name: string, parent = page, visible = true) =>
  graph.createNode('FRAME', parent, { name, width: 100, height: 100, visible }).id
const choices = (...selected: string[]) => screenChoices(graph, page, new Set(selected))
const namesOf = ({ screens }: ReturnType<typeof choices>) => screens.map(({ name }) => name)

describe('the screens offered for Roblox', () => {
  test('are the page’s shown frames, also those in sections, starting with the first', () => {
    const menu = frame('Menu')
    const section = graph.createNode('SECTION', page, { name: 'Shops', width: 500, height: 500 }).id
    frame('Shop', section)
    frame('Old', page, false)
    graph.createNode('RECTANGLE', page, { name: 'Loose', width: 10, height: 10 })
    expect(namesOf(choices())).toEqual(['Menu', 'Shop'])
    expect(choices().first).toBe(menu)
  })

  test('start with the screen around what is selected, and offer that layer too', () => {
    frame('Menu')
    const shop = frame('Shop')
    const card = frame('Card', shop)
    const label = graph.createNode('TEXT', card, { name: 'Label', width: 20, height: 10 }).id
    expect(choices(label).first).toBe(shop)
    expect(choices(card).screens.at(-1)).toEqual({ id: card, name: 'Card', selected: true })
    expect(choices(card, label)).toMatchObject({ first: shop, screens: { length: 2 } })
    expect(namesOf(choices(shop))).toEqual(['Menu', 'Shop'])
  })

  test('are the selected layer alone on a page without a frame, or none', () => {
    const loose = graph.createNode('RECTANGLE', page, { name: 'Loose', width: 9, height: 9 }).id
    expect(choices(loose)).toEqual({
      screens: [{ id: loose, name: 'Loose', selected: true }],
      first: loose
    })
    expect(choices()).toEqual({ screens: [], first: null })
  })
})
