import { afterAll, describe, expect, test } from 'bun:test'

import { encodePNG } from '@open-pencil/pixels'
import type { SceneGraph } from '@open-pencil/scene-graph'
import { copyFills } from '@open-pencil/scene-graph/copy'
import {
  asPaintedPicture,
  computeImageHash,
  imageHeader,
  isPaintedPicture
} from '@open-pencil/scene-graph/images'
import { expectDefined } from '@open-pencil/test-support/assert'

import { exportFigFile } from '#core/io/formats/fig/export'
import { parseFigFile } from '#core/io/formats/fig/read'
import { figArchive, releaseFigArchive } from '#core/kiwi/fig/session/archive/access'
import { decodePicture } from '#core/pixels/decode'

import {
  closeEditors,
  drawStroke,
  imageFill,
  openEditor,
  patternPixels,
  pictureDocument,
  rgbaOf
} from './helpers'

afterAll(closeEditors)

/** A different painted picture for each width, as a file or a board brings it. */
const paintedPNG = (width: number) =>
  asPaintedPicture(new Uint8Array(encodePNG(patternPixels(width, 20))))

const written = async (graph: SceneGraph) =>
  parseFigFile(new Uint8Array(await exportFigFile(graph)))

const isIn = (file: SceneGraph, names: Record<string, string>) =>
  Object.fromEntries(Object.entries(names).map(([use, name]) => [use, file.images.has(name)]))

describe('painted pictures in a file', () => {
  test('are known by their bytes, which read as before', async () => {
    const grid = patternPixels(70, 300)
    const plain = new Uint8Array(encodePNG(grid))
    const marked = asPaintedPicture(plain)
    expect(isPaintedPicture(plain)).toBe(false)
    expect(isPaintedPicture(marked)).toBe(true)
    expect(isPaintedPicture(new Uint8Array())).toBe(false)
    expect(asPaintedPicture(marked)).toBe(marked)
    expect(imageHeader(marked)).toEqual(imageHeader(plain))
    const read = expectDefined(await decodePicture(marked, null), 'pixels')
    expect(rgbaOf(read)).toEqual(rgbaOf(grid))
  })

  test('are marked by painting, and the picture they began as is not', async () => {
    const { editor, node, hash } = pictureDocument()
    const session = await editor.pictures.open(node.id)
    drawStroke(editor, [
      [20, 50],
      [280, 50]
    ])
    await session.close()
    const file = await written(editor.graph)
    const marks = [...file.images].map(([name, bytes]) => [name === hash, isPaintedPicture(bytes)])
    expect(marks.toSorted()).toEqual([
      [false, true],
      [true, false]
    ])
    for (const [name, bytes] of file.images) expect(computeImageHash(bytes)).toBe(name)
  })

  // Reusing the opened file writes only what changed; without it everything is written anew.
  test.each([true, false])(
    'stay wherever something uses them, and go once nothing does, reusing the file %p',
    async (reuseArchive: boolean) => {
      const made = openEditor()
      const first = made.graph.getPages()[0]
      const label = made.graph.createNode('TEXT', first.id, { name: 'Label', text: 'Two words' })
      const component = made.graph.createNode('COMPONENT', first.id, { name: 'Card' })
      made.graph.createNode('RECTANGLE', component.id, { name: 'Cover' })
      expectDefined(made.graph.createInstance(component.id, first.id, { name: 'Placed' }), 'copy')
      const other = made.graph.addPage('Other')
      const inFile = made.storeImage(paintedPNG(30))
      made.graph.createNode('RECTANGLE', other.id, { name: 'Photo', fills: [imageFill(inFile)] })
      const editor = openEditor({ graph: await written(made.graph) })
      const { graph } = editor
      expect(figArchive(graph)).toBeDefined()
      if (!reuseArchive) releaseFigArchive(graph)
      const named = (name: string) =>
        expectDefined(
          [...graph.getAllNodes()].find((node) => node.name === name),
          name
        )

      const names = {
        layer: editor.storeImage(paintedPNG(31)),
        stroke: editor.storeImage(paintedPNG(32)),
        words: editor.storeImage(paintedPNG(33)),
        override: editor.storeImage(paintedPNG(34)),
        style: editor.storeImage(paintedPNG(35)),
        note: editor.storeImage(paintedPNG(36)),
        ordinary: editor.storeImage(new Uint8Array(encodePNG(patternPixels(37, 20)))),
        undone: editor.storeImage(paintedPNG(38))
      }
      graph.updateNode(named('Card').id, { fills: [imageFill(names.layer)] })
      graph.updateNode(named('Photo').id, {
        strokes: [{ ...imageFill(names.stroke), weight: 1, align: 'INSIDE' }],
        pluginData: [{ pluginId: 'example', key: 'kept', value: `a ${names.note} b` }]
      })
      graph.updateNode(named(label.name).id, {
        styleRuns: [{ start: 0, length: 3, style: { fills: [imageFill(names.words)] } }]
      })
      const [placed] = graph.getChildren(named('Placed').id)
      editor.updateNode(placed.id, { fills: [imageFill(names.override)] })
      const source = graph.createNode('RECTANGLE', first.id, { fills: [imageFill(names.style)] })
      expectDefined(editor.createStyle({ kind: 'fill', name: 'Photo', fromNodeId: source.id }))
      graph.deleteNode(source.id)

      const file = await written(graph)
      expect(isIn(file, { ...names, inFile })).toEqual({
        layer: true,
        stroke: true,
        words: true,
        override: true,
        style: true,
        note: true,
        ordinary: true,
        undone: false,
        inFile: true
      })

      // A layer that shows it again brings it back.
      graph.updateNode(named('Card').id, { fills: copyFills([imageFill(names.undone)]) })
      const next = await written(graph)
      expect(isIn(next, { undone: names.undone, layer: names.layer })).toEqual({
        undone: true,
        layer: false
      })
      expect(graph.images.has(names.layer)).toBe(true)
    }
  )

  test('are not lost when a page was never looked at, and stay in the file it reuses', async () => {
    const made = openEditor()
    const other = made.graph.addPage('Other')
    const used = made.storeImage(paintedPNG(40))
    const layer = made.graph.createNode('RECTANGLE', other.id, { fills: [imageFill(used)] })
    const opened = await written(made.graph)
    const [first] = opened.getPages()
    opened.createNode('RECTANGLE', first.id, { name: 'New' })
    expect((await written(opened)).images.has(used)).toBe(true)
    const shown = expectDefined(
      [...opened.getAllNodes()].find(({ fills }) => fills[0]?.imageHash === used),
      layer.name
    )
    opened.updateNode(shown.id, { fills: [] })
    expect((await written(opened)).images.has(used)).toBe(true)
    releaseFigArchive(opened)
    expect((await written(opened)).images.has(used)).toBe(false)
  })
})
