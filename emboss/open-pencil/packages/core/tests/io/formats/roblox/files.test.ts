import { describe, expect, test } from 'bun:test'

import { DOMParser } from '@xmldom/xmldom'
import { strFromU8, unzipSync } from 'fflate'

import { SceneGraph } from '@open-pencil/scene-graph'
import { expectDefined } from '@open-pencil/test-support/assert'

import { getCanvasKit } from '#core/canvaskit'
import { BUILTIN_IO_FORMATS } from '#core/io/formats'
import { convertScreen, robloxFiles, robloxModel, robloxModelName } from '#core/io/formats/roblox'
import { robloxFormat } from '#core/io/formats/roblox/adapter'
import { FILLER_FILE } from '#core/io/formats/roblox/file/filler'
import { readMeText } from '#core/io/formats/roblox/file/readme'
import { item, text } from '#core/io/formats/roblox/file/values'
import { modelXML, numberText } from '#core/io/formats/roblox/file/xml'
import { bleedEdges } from '#core/io/formats/roblox/pictures/bleed'
import { encodePNG } from '#core/io/formats/roblox/pictures/png'
import type { ExportRequest } from '#core/io/types'

import { solid } from './awkward'

const RED = { r: 1, g: 0, b: 0, a: 1 }

function oneFrame() {
  const graph = new SceneGraph()
  const frame = graph.createNode('FRAME', graph.getPages()[0].id, {
    name: 'Menu',
    width: 200,
    height: 100,
    fills: [solid(RED)]
  })
  return { graph, frame }
}

describe('the screen exported', () => {
  test('is the only frame of a page when none is named', async () => {
    const { graph, frame } = oneFrame()
    const page = graph.getPages()[0]
    // A hidden frame and a loose layer beside it are no screens.
    graph.createNode('FRAME', page.id, { name: 'Old', visible: false, width: 10, height: 10 })
    graph.createNode('RECTANGLE', page.id, { name: 'Note', width: 10, height: 10 })
    const canvasKit = await getCanvasKit()
    const data = async (target: ExportRequest['target']) => {
      const result = await robloxFormat.exportContent?.({ graph, target }, undefined, { canvasKit })
      return Object.keys(unzipSync(expectDefined(result, 'the export').data as Uint8Array))
    }
    const whole = await data({ scope: 'page', pageId: page.id })
    expect(whole).toEqual(await data({ scope: 'node', nodeId: frame.id }))
    expect(whole.length).toBeGreaterThan(0)
  })

  test('has to be named among several, which the refusal lists', () => {
    const { graph, frame } = oneFrame()
    const page = graph.getPages()[0]
    const shop = graph.createNode('FRAME', page.id, { name: 'Shop', width: 10, height: 10 })
    const exported = robloxFormat.exportContent?.({
      graph,
      target: { scope: 'page', pageId: page.id }
    })
    expect(exported).rejects.toThrow(
      `choose one frame of "Menu" (${frame.id}), "Shop" (${shop.id})`
    )
  })
})

describe('the uploads of an export', () => {
  const { graph, frame } = oneFrame()
  const star = graph.createNode('STAR', frame.id, {
    name: 'Star',
    width: 40,
    height: 40,
    fills: [solid({ r: 1, g: 0.8, b: 0, a: 1 })]
  })
  const exported = async (pictureIds?: ReadonlyMap<string, string>) =>
    robloxFormat.exportContent?.(
      { graph, target: { scope: 'node', nodeId: frame.id } },
      { pictureIds },
      { canvasKit: await getCanvasKit() }
    )

  test('name each picture, its layers, and why it is one', async () => {
    expect((await exported())?.uploads).toEqual([
      {
        name: 'Menu Star',
        width: 80,
        height: 80,
        why: 'Roblox has no object of its shape',
        layers: [star.id]
      }
    ])
  })

  test('leave out what is in the account already', async () => {
    expect((await exported(new Map([['Menu Star', '123']])))?.uploads).toBeUndefined()
  })
})

describe('the model file', () => {
  test('holds any text and leaves out what XML cannot', () => {
    const value = 'a < b & "c" > \'d\' \u0000\u0008\uD800 é 日本 😀\r\n\tend'
    const xml = modelXML(item('TextLabel', { Text: text(value) }))
    const document = new DOMParser({
      onError: (_, message) => {
        throw new Error(message)
      }
    }).parseFromString(xml, 'text/xml')
    const strings = Array.from(document.getElementsByTagName('string'))
    const saved = strings.find((node) => node.getAttribute('name') === 'Text')
    expect(saved?.textContent).toBe('a < b & "c" > \'d\'  é 日本 😀\r\n\tend')
  })

  test('writes numbers without exponents, negative zeros, or nonsense', () => {
    expect([1e-9, -1e-9, 0.1 + 0.2, 100, 1e7, Number.NaN, -0.5].map(numberText)).toEqual([
      '0',
      '0',
      '0.3',
      '100',
      '10000000',
      '0',
      '-0.5'
    ])
  })
})

describe('a picture', () => {
  test('keeps the colour of its edge under see-through pixels', async () => {
    const pixels = new Uint8Array(4 * 4 * 4)
    pixels.set([200, 100, 50, 255], (1 * 4 + 1) * 4)
    const image = { data: pixels, width: 4, height: 4 }
    bleedEdges(image)
    const ck = await getCanvasKit()
    const decoded = expectDefined(ck.MakeImageFromEncoded(encodePNG(image)), 'the picture')
    const read = decoded.readPixels(0, 0, {
      width: 4,
      height: 4,
      colorType: ck.ColorType.RGBA_8888,
      alphaType: ck.AlphaType.Unpremul,
      colorSpace: ck.ColorSpace.SRGB
    })
    decoded.delete()
    expect(Array.from(read ?? []).slice(20, 24)).toEqual([200, 100, 50, 255])
    // A see-through neighbour has the colour in the file, whatever a decoder makes of it.
    expect(Array.from(image.data.slice(0, 4))).toEqual([200, 100, 50, 0])
  })
})

describe('the read me', () => {
  test('says plainly that pictures wait for the person to bring them in', () => {
    const words = readMeText({
      model: 'Shop.rbxmx',
      pictures: 3,
      withIds: 0,
      swaps: [{ from: 'Inter', to: 'BuilderSans' }]
    })
    expect(words).toContain('Emboss never uploads anything for you')
    expect(words).toContain('Pick "Shop.rbxmx"')
    expect(words).toContain('Inter became Builder Sans')
    expect(words).not.toContain('\u2014')
  })

  test('leaves the picture steps out where there is nothing to bring in', () => {
    const none = readMeText({ model: 'A.rbxmx', pictures: 0, withIds: 0, swaps: [] })
    const done = readMeText({ model: 'A.rbxmx', pictures: 2, withIds: 2, swaps: [] })
    expect(none).not.toContain('Asset Manager')
    expect(done).not.toContain('Asset Manager')
    expect(done).toContain('The pictures are filled in')
  })
})

describe('exporting as a format', () => {
  test('gives one zip for one layer and refuses more', async () => {
    const { graph, frame } = oneFrame()
    expect(BUILTIN_IO_FORMATS.map(({ id }) => id)).toContain('roblox')
    const write = expectDefined(robloxFormat.exportContent, 'the export')
    const result = await write({ graph, target: { scope: 'selection', nodeIds: [frame.id] } })
    expect(result.extension).toBe('zip')
    const files = unzipSync(result.data as Uint8Array)
    expect(Object.keys(files)).toEqual(['Menu.rbxmx', 'screen.json', 'Read me.txt'])
    const page = { scope: 'page', pageId: graph.getPages()[0].id } as const
    graph.createNode('FRAME', page.pageId, { name: 'Shop', width: 10, height: 10 })
    await expect(write({ graph, target: page })).rejects.toThrow('one screen')
  })

  test('takes a layer inside another by itself, turned or not', async () => {
    const { graph, frame } = oneFrame()
    const inner = graph.createNode('RECTANGLE', frame.id, {
      name: 'CON',
      x: 40,
      y: 20,
      width: 50,
      height: 30,
      rotation: 30,
      opacity: 0.5,
      visible: false,
      fills: [solid(RED)]
    })
    const screen = await convertScreen(graph, inner.id)
    expect(screen.root.box).toEqual({ x: 0, y: 0, width: 50, height: 30 })
    expect(screen.root.children.map(({ role, rotation }) => [role, rotation])).toEqual([['box', 0]])
    // Windows keeps CON for itself.
    expect(robloxModelName(screen)).not.toBe('CON.rbxmx')
    expect(inner.visible).toBe(false)
  })

  test('calls a screen with a very long name the same in its file and its script', async () => {
    const { graph, frame } = oneFrame()
    const cut = 'n'.repeat(99)
    graph.updateNode(frame.id, { name: `${cut} golden offer` })
    graph.createNode('STAR', frame.id, { name: 'Gem', width: 20, height: 20, fills: [solid(RED)] })
    const screen = await convertScreen(graph, frame.id)
    expect(screen.name).toBe(cut)
    const script = strFromU8(robloxFiles(screen)[FILLER_FILE])
    expect(script).toContain(`local screenName = "${cut}"`)
    expect(robloxModel(screen)).toContain(`<string name="Name">${cut}</string>`)
  })

  test('takes a frame with nothing in it, and one with nothing to show', async () => {
    const { graph, frame } = oneFrame()
    expect((await convertScreen(graph, frame.id)).root.children).toEqual([])
    graph.updateNode(frame.id, { fills: [] })
    const empty = await convertScreen(graph, frame.id)
    expect(empty.root.box.width).toBe(200)
    expect(strFromU8(robloxFiles(empty)['Menu.rbxmx'])).toContain('class="ScreenGui"')
  })
})
