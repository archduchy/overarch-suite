import { describe, expect, test } from 'bun:test'

import { readPictureIds } from '#core/io/formats/roblox'
import { PictureNames } from '#core/io/formats/roblox/pictures/names'

const NAMES = ['Coin', 'Coin 2', 'Shop button', 'Café sign', 'Map 2024001']

const read = (pasted: string) => {
  const { ids, unmatched, missing } = readPictureIds(pasted, NAMES)
  return { ids: Object.fromEntries(ids), unmatched, missing }
}

describe('reading pasted picture names and ids', () => {
  test.each([
    ['a table', 'Coin\t123456789\nShop button\t223456789'],
    ['commas', 'Coin,123456789\r\nShop button,223456789'],
    ['the number first', '123456789 Coin\n223456789 - Shop button'],
    ['addresses', 'Coin rbxassetid://123456789\nShop button: rbxassetid://223456789'],
    ['file names', 'coin.png = 123456789\nSHOP BUTTON.PNG = 223456789'],
    ['underscores', 'Coin 123456789\nshop_button 223456789'],
    [
      'web pages',
      'Coin https://create.roblox.com/store/asset/123456789/Coin\nShop button ' +
        'https://create.roblox.com/store/asset/223456789'
    ],
    ['pairs of lines', 'Coin\n123456789\n\nShop button\nrbxassetid://223456789'],
    ['other columns', 'Coin Image 128x128 123456789\nShop button Image 256x64 223456789'],
    ['JSON', '{"name": "Coin", "id": 123456789},\n{"name": "Shop button", "id": 223456789}']
  ])('takes %s', (_, pasted) => {
    const { ids, unmatched } = read(pasted)
    expect(ids).toEqual({ Coin: '123456789', 'Shop button': '223456789' })
    expect(unmatched).toEqual([])
  })

  test('tells a name from a longer one that starts with it', () => {
    expect(read('Coin 2 123456789\nCoin 223456789').ids).toEqual({
      'Coin 2': '123456789',
      Coin: '223456789'
    })
  })

  test('does not take a number in a name for its id', () => {
    expect(read('Map 2024001 123456789').ids).toEqual({ 'Map 2024001': '123456789' })
    expect(read('Map 2024001').ids).toEqual({})
  })

  test('lists what matched nothing and what is still missing', () => {
    const { ids, unmatched, missing } = read('Sword 123456789\nCoin 223456789\n\nhello')
    expect(ids).toEqual({ Coin: '223456789' })
    expect(unmatched).toEqual(['Sword 123456789'])
    expect(missing).toEqual(['Coin 2', 'Shop button', 'Café sign', 'Map 2024001'])
  })

  test('reads nothing from nothing', () => {
    expect(read('').ids).toEqual({})
    expect(read('just words\nCoin').ids).toEqual({})
  })

  test('tells any two names a screen gives its pictures apart', () => {
    const book = new PictureNames()
    const names = [
      ['icon', 'coin'],
      ['coin-icon', 'Screen'],
      ['Coin Icon', 'Screen'],
      ['coin_icon', 'Screen'],
      ['coin-icon 2', 'Screen'],
      ['Slot 1', 'Screen'],
      ['Slot-1', 'Screen'],
      ['---', 'Screen'],
      ['_', 'Screen']
    ].map(([name, holder]) => book.next(name, holder))
    const wanted = Object.fromEntries(names.map((name, index) => [name, `${1111111110 + index}`]))
    const pasted = names.map((name) => `${name} ${wanted[name]}`)
    const { ids, unmatched, missing } = readPictureIds(pasted.join('\n'), names)
    expect(Object.fromEntries(ids)).toEqual(wanted)
    expect(unmatched).toEqual([])
    expect(missing).toEqual([])
  })

  test('does not take a second picture of a name for the first', () => {
    const two = readPictureIds('Gem 1111111111\nGem 2 1111111112', ['Gem'])
    expect(Object.fromEntries(two.ids)).toEqual({ Gem: '1111111111' })
    expect(two.unmatched).toEqual(['Gem 2 1111111112'])
    const turned = readPictureIds('Gem 2.png = 1111111112\nGem.png = 1111111111', ['Gem'])
    expect(Object.fromEntries(turned.ids)).toEqual({ Gem: '1111111111' })
    expect(turned.unmatched).toEqual(['Gem 2.png = 1111111112'])
    const script = readPictureIds('["Gem 2"] = "1111111112",\nGem 3\n1111111113', ['Gem'])
    expect(Object.fromEntries(script.ids)).toEqual({})
    expect(script.missing).toEqual(['Gem'])
    expect(script.unmatched).toEqual(['["Gem 2"] = "1111111112",', '1111111113'])
  })

  test('keeps the number of a line with the name alone over one that says more', () => {
    const lines = ['Gem 1111111111', 'Gem blue 1111111112']
    for (const pasted of [lines, lines.toReversed()]) {
      const { ids, unmatched } = readPictureIds(pasted.join('\n'), ['Gem'])
      expect(Object.fromEntries(ids)).toEqual({ Gem: '1111111111' })
      expect(unmatched).toEqual(['Gem blue 1111111112'])
    }
    const mended = readPictureIds('Gem 1111111111\nGem 1111111113', ['Gem'])
    expect(Object.fromEntries(mended.ids)).toEqual({ Gem: '1111111113' })
    expect(mended.unmatched).toEqual([])
  })
})
