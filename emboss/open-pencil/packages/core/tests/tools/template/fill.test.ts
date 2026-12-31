import { describe, expect, test } from 'bun:test'

import { getTool } from '#core-tests/helpers/tools'

import { SceneGraph, type SceneNode } from '@open-pencil/scene-graph'
import { colorToHex } from '@open-pencil/scene-graph/color'
import { expectDefined } from '@open-pencil/test-support/assert'

import { FigmaAPI } from '#core/figma-api'
import { computeAllLayouts } from '#core/layout'

interface Answer {
  id: string
  cards: { id: string; name: string }[]
  unused_columns?: string[]
  missing_columns?: string[]
}

const RED = { r: 1, g: 0, b: 0, a: 1 }

function setup() {
  const graph = new SceneGraph()
  const figma = new FigmaAPI(graph)
  const page = figma.currentPageId
  const card = graph.createNode('FRAME', page, {
    name: 'Card',
    x: 40,
    y: 60,
    width: 100,
    height: 140
  })
  const inside = (type: SceneNode['type'], name: string, props: Partial<SceneNode> = {}) =>
    graph.createNode(type, card.id, { name, width: 50, height: 20, ...props })
  const picture = (name: string, imageHash: string) =>
    graph.createNode('RECTANGLE', page, {
      name,
      width: 10,
      height: 10,
      fills: [
        {
          type: 'IMAGE',
          color: RED,
          opacity: 1,
          visible: true,
          imageHash,
          imageScaleMode: 'FILL'
        }
      ]
    })
  const fill = async (args: Record<string, unknown>, id = card.id) => {
    const tool = getTool('fill_template')
    await tool.loadFonts(figma, { id, ...args })
    // eslint-disable-next-line typescript/no-unsafe-type-assertion -- The tool answers so.
    return (await tool.execute(figma, { id, ...args })) as Answer
  }
  const child = (cardId: string, name: string) =>
    expectDefined(
      graph.getChildren(cardId).find((node) => node.name === name),
      name
    )
  return { graph, figma, page, card, inside, picture, fill, child }
}

describe('fill_template', () => {
  test('makes one card per row, in rows of the asked length', async () => {
    const { graph, inside, fill, child } = setup()
    inside('TEXT', 'Name', { text: '{name}' })
    const made = await fill({
      csv: '\uFEFFName;Note\r\nSword;"a; ""sharp"" one"\r\n\r\nBow;\r\nAxe;x',
      columns: 2,
      gap: 10
    })
    expect(made.cards.map(({ name }) => name)).toEqual(['Sword', 'Bow', 'Axe'])
    expect(made.unused_columns).toEqual(['Note'])
    expect(made.cards.map(({ id }) => child(id, 'Name').text)).toEqual(['Sword', 'Bow', 'Axe'])
    computeAllLayouts(graph)
    const places = made.cards.map(({ id }) => expectDefined(graph.getNode(id), id))
    expect(places.map(({ x, y }) => [x, y])).toEqual([
      [0, 0],
      [110, 0],
      [0, 150]
    ])
    const frame = expectDefined(graph.getNode(made.id), 'frame')
    expect([frame.x, frame.y, frame.width, frame.height]).toEqual([40, 280, 210, 290])
  })

  test('keeps the style of a placeholder and the text round it', async () => {
    const { inside, fill, child } = setup()
    inside('TEXT', 'Line', {
      text: 'Costs {price} gold',
      styleRuns: [{ start: 6, length: 7, style: { textDecoration: 'UNDERLINE' } }]
    })
    const { cards } = await fill({ rows: [{ price: 1250 }] })
    const line = child(cards[0].id, 'Line')
    expect(line.text).toBe('Costs 1250 gold')
    expect(line.styleRuns).toEqual([
      { start: 6, length: 4, style: { textDecoration: 'UNDERLINE' } }
    ])
  })

  test('reads colours, pictures, and yes or no from layer names', async () => {
    const { inside, picture, fill, child } = setup()
    inside('RECTANGLE', '{tint}')
    inside('RECTANGLE', '{photo}')
    inside('RECTANGLE', '{sale?}')
    picture('Bed', 'bed-hash')
    const { cards } = await fill({
      rows: [
        { tint: '#00FF00', photo: 'Bed', sale: 'no' },
        { tint: 'blue', photo: null, sale: true }
      ]
    })
    const [first, second] = cards.map(({ id }) => ({
      tint: colorToHex(child(id, '{tint}').fills[0].color),
      photo: child(id, '{photo}'),
      sale: child(id, '{sale?}').visible
    }))
    expect([first.tint, first.sale, second.tint, second.sale]).toEqual([
      '#00FF00',
      false,
      '#0000FF',
      true
    ])
    expect(first.photo.fills[0]).toMatchObject({ type: 'IMAGE', imageHash: 'bed-hash' })
    expect(second.photo.visible).toBe(false)
  })

  test('fills the properties and the swaps of a component', async () => {
    const { graph, figma, page, fill } = setup()
    const icons = ['Star', 'Moon'].map((name) =>
      graph.createNode('COMPONENT', page, { name, width: 10, height: 10 })
    )
    const component = figma.createComponent()
    component.name = 'Unit'
    const label = figma.createText()
    component.appendChild(label)
    const property = component.addComponentProperty('Title', 'TEXT', 'None')
    label.componentPropertyReferences = { characters: property }
    const slot = expectDefined(graph.createInstance(icons[0].id, component.id), 'slot')
    graph.updateNode(slot.id, { name: '{icon}' })
    const { cards } = await fill({ rows: [{ title: 'Knight', icon: 'moon' }] }, component.id)
    const card = expectDefined(graph.getNode(cards[0].id), 'card')
    expect([card.type, card.componentId]).toEqual(['INSTANCE', component.id])
    const [text, icon] = graph.getChildren(card.id)
    expect([text.text, icon.componentId]).toEqual(['Knight', icons[1].id])
  })

  test('replaces the cards of an earlier call', async () => {
    const { graph, inside, fill, child } = setup()
    inside('TEXT', 'Name', { text: '{name}' })
    const first = await fill({ rows: [{ name: 'A' }, { name: 'B' }] })
    const again = await fill({ rows: [{ name: 'C' }], replace_id: first.id })
    expect(again.id).toBe(first.id)
    expect(graph.getNode(first.id)?.childIds).toEqual([again.cards[0].id])
    expect(child(again.cards[0].id, 'Name').text).toBe('C')
  })

  test('names the row that cannot be filled', async () => {
    const { inside, fill } = setup()
    inside('RECTANGLE', '{photo}')
    const refused = fill({ rows: [{ photo: '#FF0000' }, { photo: 'Nowhere' }] })
    await expect(refused).rejects.toThrow(
      'Row 2: There is no colour or layer with a picture "Nowhere"'
    )
  })

  test('names the columns a template asks for in vain, and refuses a broken table', async () => {
    const { inside, fill } = setup()
    inside('TEXT', 'Name', { text: '{name} {level}' })
    expect((await fill({ rows: [{ name: 'A' }] })).missing_columns).toEqual(['level'])
    await expect(fill({ csv: 'a,b\n1,2,3' })).rejects.toThrow('Row 1 of the CSV has 3 cells')
    await expect(fill({ csv: 'a,b' })).rejects.toThrow('The table has no rows')
    await expect(fill({})).rejects.toThrow('Pass csv or rows')
  })
})
