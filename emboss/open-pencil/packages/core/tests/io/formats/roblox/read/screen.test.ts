import { describe, expect, test } from 'bun:test'

import { toUint8Array } from 'js-base64'

import { robloxMark } from '#core/io/formats/roblox/read/layers'

import { boxOf, openScreen, SHOP } from './screens'
import { SHOP_BINARY } from './shop-binary'

const SIZE = { width: 1000, height: 600 }

describe('A Roblox screen as a design', () => {
  test('stands where Roblox lays it out', async () => {
    const { root, layer } = await openScreen({ data: SHOP, size: SIZE })
    expect([root.name, root.x, root.y, root.width, root.height]).toEqual([
      'Shop',
      100,
      50,
      1000,
      600
    ])
    // Half the width, 400 high, its middle 20 below the screen's.
    expect(boxOf(layer('Panel'))).toEqual([250, 120, 500, 400])
    // The padding moves what the panel holds: 20 across and a tenth of its height down.
    expect(boxOf(layer('Panel/Title')).slice(0, 2)).toEqual([20, 40])
    expect(boxOf(layer('Panel/Items'))).toEqual([20, 100, 460, 100])
    // The list goes by LayoutOrder, so the second button is first.
    expect(boxOf(layer('Panel/Items/Buy 2'))).toEqual([0, 0, 140, 100])
    expect(boxOf(layer('Panel/Items/Buy'))).toEqual([150, 0, 100, 100])
  })

  test('has the look of its objects', async () => {
    const { layer } = await openScreen({ data: SHOP, size: SIZE })
    const panel = layer('Panel')
    expect(panel.cornerRadius).toBe(12)
    expect(panel.fills).toMatchObject([
      { type: 'SOLID', color: { r: 0.2, g: 0.2, b: 0.4 }, opacity: 0.75 }
    ])
    expect(panel.strokes).toEqual([])
    const title = layer('Panel/Title')
    expect(title).toMatchObject({
      type: 'TEXT',
      text: 'Buy & sell',
      fontFamily: 'Fredoka One',
      textAlignHorizontal: 'LEFT',
      textAlignVertical: 'CENTER'
    })
    const button = layer('Panel/Items/Buy')
    expect(button.strokes).toMatchObject([{ weight: 3, align: 'OUTSIDE', join: 'ROUND' }])
    expect(layer('Panel/Items/Buy/Text').text).toBe('Buy')
  })

  test('says which object each layer is', async () => {
    const { layer } = await openScreen({ data: SHOP, size: SIZE })
    // A script of the same name comes first in the game, so the frame is the second "Panel".
    expect(robloxMark(layer('Panel'))).toMatchObject({
      referent: 'RBXAAC',
      className: 'Frame',
      part: 'box',
      path: [{ name: 'Panel', nth: 2 }]
    })
    expect(robloxMark(layer('Panel/Items/Buy 2'))).toMatchObject({
      referent: 'RBXAAL',
      path: [
        { name: 'Panel', nth: 2 },
        { name: 'Items', nth: 1 },
        { name: 'Buy', nth: 2 }
      ]
    })
  })

  test('starts below the bar Roblox keeps for itself unless it reaches the top', async () => {
    const below = SHOP.replace('<token name="ScreenInsets">0<', '<token name="ScreenInsets">2<')
    const { layer } = await openScreen({ data: below, size: { ...SIZE, topBar: 58 } })
    // The panel's middle is that of the 542 pixels left, 20 further down.
    expect(boxOf(layer('Panel'))).toEqual([250, 149, 500, 400])
  })

  test('is the same from a binary file', async () => {
    const written = await openScreen({ data: SHOP, size: SIZE })
    const binary = await openScreen({ data: toUint8Array(SHOP_BINARY), size: SIZE })
    for (const path of ['Panel', 'Panel/Title', 'Panel/Items', 'Panel/Items/Buy']) {
      const [a, b] = [written.layer(path), binary.layer(path)]
      expect([path, b.type, ...boxOf(b)]).toEqual([path, a.type, ...boxOf(a)])
      expect(b.cornerRadius).toBe(a.cornerRadius)
      expect(robloxMark(b)?.path).toEqual(robloxMark(a)?.path)
    }
    expect(binary.layer('Panel/Title').text).toBe('Buy & sell')
  })

  test('is named where the file has more than one', async () => {
    const two = SHOP.replace(
      '</roblox>',
      `${SHOP.slice(SHOP.indexOf('<Item class="ScreenGui"'), SHOP.lastIndexOf('</roblox>')).replace('>Shop<', '>Bag<')}</roblox>`
    )
    await expect(openScreen({ data: two })).rejects.toThrow('The file has: Shop, Bag')
    await expect(openScreen({ data: two, screen: 'Map' })).rejects.toThrow('no screen "Map"')
    expect((await openScreen({ data: two, screen: 'Bag' })).root.name).toBe('Bag')
  })

  test('refuses a file that is none of Roblox', async () => {
    await expect(openScreen({ data: '<svg></svg>' })).rejects.toThrow('not a Roblox model')
    await expect(openScreen({ data: '<roblox version="4"><Item>' })).rejects.toThrow('ends before')
    await expect(
      openScreen({ data: '<!DOCTYPE a [<!ENTITY b "c">]><roblox></roblox>' })
    ).rejects.toThrow('document type')
  })
})

describe('A list of rectangles as a design', () => {
  const list = {
    name: 'Hud',
    path: ['StarterGui', 'Hud'],
    width: 800,
    height: 450,
    objects: [
      {
        name: 'Bar',
        x: 100,
        y: 20,
        width: 300,
        height: 40,
        color: '#204060',
        radius: 8,
        children: [
          {
            name: 'Coins',
            x: 110,
            y: 25,
            width: 80,
            height: 30,
            text: '1,250',
            textColor: '#ffffff'
          }
        ]
      }
    ]
  }

  test('stands where the list says', async () => {
    const { root, layer } = await openScreen({ data: JSON.stringify(list) })
    expect([root.name, root.width, root.height]).toEqual(['Hud', 800, 450])
    expect(boxOf(layer('Bar'))).toEqual([100, 20, 300, 40])
    expect(layer('Bar').cornerRadius).toBe(8)
    // The list's places are the screen's; a layer's are its parent's.
    expect(boxOf(layer('Bar/Coins')).slice(0, 2)).toEqual([10, 5])
    expect(layer('Bar/Coins').text).toBe('1,250')
  })

  test('names what is wrong in it', async () => {
    await expect(openScreen({ data: '{"objects": []}' })).rejects.toThrow('no objects')
    await expect(
      openScreen({ data: '[{"name":"A","x":0,"y":0,"width":9,"height":9,"color":"blurple"}]' })
    ).rejects.toThrow('blurple')
  })
})
