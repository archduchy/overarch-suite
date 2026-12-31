import { describe, expect, test } from 'bun:test'

import { boxOf, openScreen, SHOP } from '#core-tests/io/formats/roblox/read/screens'

import type { Fill } from '@open-pencil/scene-graph'

import { screenChanges } from '#core/io/formats/roblox/write-back/changes'
import { patchedModel } from '#core/io/formats/roblox/write-back/model'
import { changesScript } from '#core/io/formats/roblox/write-back/script'

const SIZE = { width: 1000, height: 600 }
const red: Fill = { type: 'SOLID', color: { r: 1, g: 0, b: 0, a: 1 }, opacity: 1, visible: true }

const openShop = () => openScreen({ data: SHOP, size: SIZE })

/** The lines of `text` that `other` has not. */
const linesOnlyIn = (text: string, other: string) => {
  const there = new Set(other.split('\n'))
  return text
    .split('\n')
    .filter((line) => !there.has(line))
    .map((line) => line.trim())
}

describe('The look of a Roblox screen written back', () => {
  test('is nothing where nothing changed', async () => {
    const { graph, root } = await openShop()
    const changes = screenChanges(graph, root.id)
    expect(changes.changes).toEqual([])
    expect(changes.notWritten).toEqual([])
    expect(patchedModel(SHOP, changes).text).toBe(SHOP)
  })

  test('changes the properties of that look and no other sign of the file', async () => {
    const { graph, root, layer } = await openShop()
    graph.updateNode(layer('Panel').id, { fills: [red] })
    graph.updateNode(layer('Panel/Title').id, { text: 'Sell < buy' })
    const { text, objects, notWritten } = patchedModel(SHOP, screenChanges(graph, root.id))
    expect(objects).toBe(2)
    expect(notWritten).toEqual([])
    expect(linesOnlyIn(text, SHOP)).toEqual([
      '<Color3 name="BackgroundColor3"><R>1</R><G>0</G><B>0</B></Color3>',
      '<float name="BackgroundTransparency">0</float>',
      '<string name="Text">Sell &lt; buy</string>'
    ])
    expect(linesOnlyIn(SHOP, text)).toEqual([
      '<Color3 name="BackgroundColor3"><R>0.2</R><G>0.2</G><B>0.4</B></Color3>',
      '<float name="BackgroundTransparency">0.25</float>',
      '<string name="Text">Buy &amp; sell</string>'
    ])
  })

  test('opens again as the design it came from', async () => {
    const { graph, root, layer } = await openShop()
    const panel = layer('Panel')
    graph.updateNode(panel.id, { x: 200, width: 640, height: 300, rotation: 5, fills: [red] })
    graph.updateNode(layer('Panel/Items').id, { x: 30, y: 90, width: 500 })
    graph.updateNode(layer('Panel/Items/Buy').id, {
      width: 180,
      cornerRadius: 10,
      strokes: [{ ...red, weight: 5, align: 'CENTER', join: 'MITER' }]
    })
    const { text } = patchedModel(SHOP, screenChanges(graph, root.id))
    const again = await openScreen({ data: text, size: SIZE })
    for (const path of ['Panel', 'Panel/Items', 'Panel/Items/Buy 2'])
      expect([path, ...boxOf(again.layer(path))]).toEqual([path, ...boxOf(layer(path))])
    expect(again.layer('Panel').rotation).toBe(5)
    expect(again.layer('Panel/Items/Buy')).toMatchObject({
      width: 180,
      cornerRadius: 10,
      strokes: [{ weight: 5, align: 'CENTER', join: 'MITER', color: red.color }]
    })
  })

  test('keeps an offset an offset and a share a share', async () => {
    const { graph, root, layer } = await openShop()
    graph.updateNode(layer('Panel').id, { width: 600, height: 420 })
    const [{ set }] = screenChanges(graph, root.id).changes
    expect(set.Size).toEqual({
      type: 'UDim2',
      value: { x: { scale: 0.6, offset: 0 }, y: { scale: 0, offset: 420 } }
    })
  })

  test('puts a gradient under the object and switches a lost outline off', async () => {
    const { graph, root, layer } = await openShop()
    graph.updateNode(layer('Panel').id, {
      fills: [
        {
          type: 'GRADIENT_LINEAR',
          color: { r: 0, g: 0, b: 0, a: 1 },
          opacity: 1,
          visible: true,
          gradientStops: [
            { position: 0, color: { r: 1, g: 0, b: 0, a: 1 } },
            { position: 1, color: { r: 0, g: 0, b: 1, a: 0.5 } }
          ],
          gradientTransform: { m00: 1, m01: 0, m02: 0, m10: 0, m11: 1, m12: 0 }
        }
      ]
    })
    graph.updateNode(layer('Panel/Items/Buy').id, { strokes: [] })
    const { text } = patchedModel(SHOP, screenChanges(graph, root.id))
    expect(text).toContain('<Item class="UIGradient"')
    const again = await openScreen({ data: text, size: SIZE })
    expect(again.layer('Panel').fills).toMatchObject([
      {
        type: 'GRADIENT_LINEAR',
        gradientStops: [
          { position: 0, color: { r: 1, g: 0, b: 0, a: 1 } },
          { position: 1, color: { r: 0, g: 0, b: 1, a: 0.5 } }
        ]
      }
    ])
    expect(again.layer('Panel/Items/Buy').strokes).toEqual([])
    expect(again.layer('Panel/Items/Buy/Text').text).toBe('Buy')
  })

  test('names what does not go back', async () => {
    const { graph, root, layer } = await openShop()
    graph.createNode('RECTANGLE', layer('Panel').id, { name: 'Badge' })
    graph.cloneTree(layer('Panel/Title').id, layer('Panel').id, { name: 'Title copy' })
    graph.updateNode(layer('Panel/Items/Buy').id, { x: 300, opacity: 0.5 })
    graph.deleteNode(layer('Panel/Items/Buy 2').id)
    const { changes, notWritten } = screenChanges(graph, root.id)
    expect(changes).toEqual([])
    expect(notWritten.join('\n')).toContain('Badge, Title copy')
    expect(notWritten.join('\n')).toContain('UIListLayout places keep their place in it: Buy')
    expect(notWritten.join('\n')).toContain('only a CanvasGroup fades')
    expect(notWritten.join('\n')).toContain('1 layer was deleted')
  })

  test('finds its objects again in a file saved anew, and refuses another one', async () => {
    const { graph, root, layer } = await openShop()
    graph.updateNode(layer('Panel').id, { fills: [red] })
    const changes = screenChanges(graph, root.id)
    const renumbered = SHOP.replaceAll('RBXAA', 'RBX0')
    expect(patchedModel(renumbered, changes).objects).toBe(1)
    const other = SHOP.replaceAll('>Panel<', '>Board<')
    expect(() => patchedModel(other, changes)).toThrow('None of the changed objects')
  })

  test('leaves out an object whose place now holds another one of its name', async () => {
    const { graph, root, layer } = await openShop()
    graph.updateNode(layer('Panel').id, { fills: [red] })
    graph.updateNode(layer('Panel/Items/Buy').id, { visible: false })
    const changes = screenChanges(graph, root.id)
    // A newer copy, in which somebody put a second "Buy" button before the first.
    const before = SHOP.indexOf('<Item class="TextButton" referent="RBXAAI">')
    const newer = `${SHOP.slice(0, before)}<Item class="TextButton" referent="RBXNEW"><Properties><string name="Name">Buy</string></Properties></Item>${SHOP.slice(before)}`
    const { text, objects, notWritten } = patchedModel(newer, changes)
    expect(objects).toBe(1)
    expect(text).not.toContain('name="Visible"')
    expect(notWritten).toEqual([
      'Another object of the same name may stand in the place of these, so they are as they were: Panel/Items/Buy'
    ])
  })

  test('is a script that finds each object by its place', async () => {
    const { graph, root, layer } = await openShop()
    graph.updateNode(layer('Panel/Items/Buy 2').id, { fills: [red], visible: false })
    const script = changesScript(screenChanges(graph, root.id))
    expect(script).toContain(
      '{ path = { { "Panel", 2 }, { "Items", 1 }, { "Buy", 2 } }, class = "TextButton", set = { Visible = false, BackgroundColor3 = Color3.new(1, 0, 0) } },'
    )
    expect(script).not.toContain('Source')
  })

  test('needs the layer the screen was opened into', async () => {
    const { graph, layer } = await openShop()
    expect(() => screenChanges(graph, layer('Panel').id)).toThrow('outermost layer')
  })
})
