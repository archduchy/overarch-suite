import { describe, expect, test } from 'bun:test'

import { SHOP } from '#core-tests/io/formats/roblox/read/screens'
import { SHOP_BINARY } from '#core-tests/io/formats/roblox/read/shop-binary'

import { FigmaAPI } from '@open-pencil/core/figma-api'
import { SceneGraph } from '@open-pencil/scene-graph'
import { expectDefined } from '@open-pencil/test-support/assert'

import { graphOf } from '#core/figma-api/graph'
import { exportRobloxChanges, importRobloxScreen } from '#core/tools/roblox'

interface Opened {
  id: string
  layers: number
  not_shown?: string[]
}

async function openShop(data = SHOP) {
  const figma = new FigmaAPI(new SceneGraph())
  const result = (await importRobloxScreen.execute(figma, {
    data,
    width: 1000,
    height: 600
  })) as Opened
  const named = (name: string) =>
    expectDefined([...graphOf(figma).getAllNodes()].find((node) => node.name === name))
  return { figma, result, named }
}

describe('import_roblox_screen', () => {
  test('opens a file as text and as Base64', async () => {
    const { result, named } = await openShop()
    expect(result.layers).toBe(7)
    expect(named('Panel').width).toBe(500)
    expect((await openShop(SHOP_BINARY)).result.layers).toBe(7)
  })

  test('puts the screen beside what the page holds', async () => {
    const figma = new FigmaAPI(new SceneGraph())
    graphOf(figma).createNode('FRAME', figma.currentPage.id, {
      x: 0,
      y: 30,
      width: 200,
      height: 80
    })
    const { id } = (await importRobloxScreen.execute(figma, { data: SHOP })) as Opened
    const node = expectDefined(graphOf(figma).getNode(id))
    expect(node.x).toBeGreaterThan(200)
    expect(node.y).toBe(30)
  })
})

describe('export_roblox_changes', () => {
  test('gives a script by default and the changed file where it is given', async () => {
    const { figma, result, named } = await openShop()
    graphOf(figma).updateNode(named('Title').id, { text: 'Open' })
    expect(await exportRobloxChanges.execute(figma, { id: result.id, as: 'script' })).toMatchObject(
      {
        file_name: 'Shop.luau',
        objects: 1,
        text: expect.stringContaining('set = { Text = "Open" }')
      }
    )
    expect(
      await exportRobloxChanges.execute(figma, { id: result.id, as: 'model', source: SHOP })
    ).toEqual({
      file_name: 'Shop.rbxmx',
      objects: 1,
      text: SHOP.replace('Buy &amp; sell', 'Open')
    })
  })

  test('says what it needs', async () => {
    const { figma, result } = await openShop()
    const ask = async (args: object) =>
      exportRobloxChanges.execute(figma, { id: result.id, as: 'model', ...args })
    await expect(ask({})).rejects.toThrow('source_path')
    await expect(ask({ source: SHOP_BINARY })).rejects.toThrow('as .rbxmx')
  })
})
