import { describe, expect, test } from 'bun:test'

import { encodeArchive, open } from '#core-tests/helpers/fig/archive'
import { recordsOf } from '#core-tests/helpers/fig/patch'

import { createEditor } from '@open-pencil/core'
import { exportFigFile } from '@open-pencil/core/io/formats/fig'
import { parseFigBuffer } from '@open-pencil/fig'
import { initCodec } from '@open-pencil/kiwi/fig/codec'
import { SceneGraph } from '@open-pencil/scene-graph'
import type { PrototypeDevice } from '@open-pencil/scene-graph/prototype'

import { releaseFigArchive } from '#core/kiwi/fig/session/archive/access'

const PAGE = 'Screens'

function document(prototypeDevice: PrototypeDevice | null = null) {
  const graph = new SceneGraph()
  const page = graph.getPages()[0]
  graph.updateNode(page.id, { name: PAGE, prototypeDevice })
  graph.createNode('FRAME', page.id, { name: 'Home', width: 100, height: 200 })
  return graph
}

const pageRecord = (bytes: Uint8Array) =>
  [...recordsOf(bytes).values()].find(({ name }) => name === PAGE)
const recordOf = (bytes: Uint8Array) => pageRecord(bytes)?.prototypeDevice
const colorOf = (bytes: Uint8Array) => pageRecord(bytes)?.prototypeBackgroundColor
const backgroundOf = (graph: SceneGraph) => graph.getPages()[0].prototypeBackground
const deviceOf = (graph: SceneGraph) => graph.getPages()[0].prototypeDevice

/** A saved page whose record holds `fields`, as Figma writes them. */
async function figmaPage(fields: object) {
  await initCodec()
  const parsed = parseFigBuffer((await exportFigFile(document())).slice().buffer)
  const page = parsed.nodeChanges.find(({ name }) => name === PAGE)
  if (!page) throw new Error('No page')
  Object.assign(page, fields)
  return encodeArchive(parsed)
}
const figmaFile = (prototypeDevice: unknown) => figmaPage({ prototypeDevice })

describe("a page's device in a .fig", () => {
  test('comes back as it was, whatever it is', async () => {
    const size = { width: 390, height: 844 }
    const devices: (PrototypeDevice | null)[] = [
      null,
      { type: 'PRESENTATION', rotation: 'NONE' },
      { type: 'CUSTOM', size, rotation: 'CCW_90' },
      { type: 'PRESET', size, presetIdentifier: 'APPLE_IPHONE_14_MIDNIGHT', rotation: 'NONE' },
      { type: 'PRESET', size, presetIdentifier: 'iphone-17', rotation: 'CCW_90' },
      { type: 'PRESET', size, presetIdentifier: 'ACME_PHONE_9_TEAL', rotation: 'NONE' }
    ]
    for (const device of devices)
      expect(deviceOf(await open(await exportFigFile(document(device))))).toEqual(device)
  })

  test("saves this app's own presets as a custom size, which Figma has", async () => {
    const size = { width: 402, height: 874 }
    const own = { type: 'PRESET', size, presetIdentifier: 'iphone-17', rotation: 'NONE' } as const
    expect(recordOf(await exportFigFile(document(own)))).toEqual({
      type: 'CUSTOM',
      size: { x: 402, y: 874 },
      presetIdentifier: 'iphone-17',
      rotation: 'NONE'
    })
  })

  for (const patching of [true, false])
    test(`stays as Figma wrote it until it is changed, in ${patching ? 'a patch' : 'a full save'}`, async () => {
      const record = {
        type: 'PRESET',
        size: { x: 375, y: 667 },
        presetIdentifier: 'ACME_PHONE_9_TEAL',
        rotation: 'CCW_90',
        device: 'IOS_SIMULATOR'
      }
      const editor = createEditor({ graph: await open(await figmaFile(record)) })
      if (!patching) releaseFigArchive(editor.graph)
      expect(deviceOf(editor.graph)).toEqual({
        type: 'PRESET',
        size: { width: 375, height: 667 },
        presetIdentifier: 'ACME_PHONE_9_TEAL',
        rotation: 'CCW_90'
      })
      editor.renamePage(editor.state.currentPageId, PAGE)
      editor.setPageColor({ r: 1, g: 0, b: 0, a: 1 })
      expect(recordOf(await exportFigFile(editor.graph))).toEqual(record)

      const next: PrototypeDevice = {
        type: 'CUSTOM',
        size: { width: 300, height: 500 },
        rotation: 'NONE'
      }
      editor.setPrototypeDevice(next)
      const saved = await exportFigFile(editor.graph)
      expect(recordOf(saved)).toEqual({
        type: 'CUSTOM',
        size: { x: 300, y: 500 },
        rotation: 'NONE'
      })
      expect(deviceOf(await open(saved))).toEqual(next)

      editor.setPrototypeDevice(null)
      expect(deviceOf(await open(await exportFigFile(editor.graph)))).toBeNull()
      editor.dispose()
    })

  test('is read without what could not be drawn', async () => {
    const read = async (record: unknown) => deviceOf(await open(await figmaFile(record)))
    expect(await read({ type: 'NONE', rotation: 'NONE' })).toBeNull()
    expect(await read({ rotation: 'NONE' })).toBeNull()
    expect(await read({ type: 'PRESET', presetIdentifier: 'X' })).toEqual({
      type: 'PRESET',
      presetIdentifier: 'X',
      rotation: 'NONE'
    })
    expect(await read({ type: 'CUSTOM', size: { x: 0, y: -4 } })).toEqual({
      type: 'CUSTOM',
      rotation: 'NONE'
    })
    expect(await read({ type: 'CUSTOM', size: { x: 1e30, y: 5 } })).toEqual({
      type: 'CUSTOM',
      size: { width: 10_000, height: 5 },
      rotation: 'NONE'
    })
  })
})

describe("the colour around a page's prototypes in a .fig", () => {
  const color = { r: 0.25, g: 0.5, b: 0.75, a: 0.5 }

  test('comes back as it was, and a page without one saves none', async () => {
    const graph = document()
    expect(colorOf(await exportFigFile(graph))).toBeUndefined()
    graph.updateNode(graph.getPages()[0].id, { prototypeBackground: color })
    const saved = await exportFigFile(graph)
    expect(colorOf(saved)).toEqual(color)
    expect(backgroundOf(await open(saved))).toEqual(color)
  })

  for (const patching of [true, false])
    test(`stays as the file had it until it is changed, in ${patching ? 'a patch' : 'a full save'}`, async () => {
      // Brighter than a screen shows, which this app reads as the most it does.
      const record = { r: 1.5, g: 0.5, b: 0, a: 1 }
      const file = await figmaPage({ prototypeBackgroundColor: record })
      const editor = createEditor({ graph: await open(file) })
      if (!patching) releaseFigArchive(editor.graph)
      expect(backgroundOf(editor.graph)).toEqual({ r: 1, g: 0.5, b: 0, a: 1 })
      editor.setPageColor({ r: 1, g: 0, b: 0, a: 1 })
      expect(colorOf(await exportFigFile(editor.graph))).toEqual(record)

      editor.setPrototypeBackground(color)
      const saved = await exportFigFile(editor.graph)
      expect(colorOf(saved)).toEqual(color)
      expect(backgroundOf(await open(saved))).toEqual(color)

      editor.setPrototypeBackground(null)
      expect(backgroundOf(await open(await exportFigFile(editor.graph)))).toBeNull()
      editor.dispose()
    })
})
