import { encodePNG, TileGrid } from '@open-pencil/pixels'
import type { Fill, SceneNode } from '@open-pencil/scene-graph'
import { expectDefined } from '@open-pencil/test-support/assert'

import { SkiaRenderer } from '#core/canvas'
import { getCanvasKit } from '#core/canvaskit'
import { createEditor, type Editor } from '#core/editor'
import { exportFigFile } from '#core/io/formats/fig/export'
import { parseFigFile } from '#core/io/formats/fig/read'
import type { StrokeOptions } from '#core/pixels'

export const ck = await getCanvasKit()

/** A round, hard, opaque brush. */
export const RED: StrokeOptions = {
  size: 20,
  hardness: 1,
  flow: 1,
  spacing: 0.1,
  opacity: 1,
  color: [255, 0, 0]
}

/** Every pixel its own colour, with see-through ones that still have one. */
export function patternPixels(width: number, height: number): TileGrid {
  const rgba = new Uint8ClampedArray(width * height * 4)
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const isSolid = (y >> 4) % 2 === 0
      const alpha = (x >> 4) % 3 === 0 ? 0 : Number(isSolid) * 127 + 128
      rgba.set([x & 255, y & 255, (x * 7 + y * 3) & 255, alpha], (y * width + x) * 4)
    }
  }
  return TileGrid.fromRgba(rgba, width, height)
}

export function imageFill(imageHash: string, more: Partial<Fill> = {}): Fill {
  return {
    type: 'IMAGE',
    color: { r: 0, g: 0, b: 0, a: 1 },
    opacity: 1,
    visible: true,
    imageHash,
    imageScaleMode: 'FILL',
    ...more
  }
}

export interface Painted {
  editor: Editor
  pageId: string
  node: SceneNode
  hash: string
  /** The pixels of the stored image, as they were given. */
  original: TileGrid
}

const opened: Editor[] = []

export function openEditor(options: Parameters<typeof createEditor>[0] = {}): Editor {
  const editor = createEditor(options)
  opened.push(editor)
  editor.setCanvasKit(ck, new SkiaRenderer(ck, expectDefined(ck.MakeSurface(1, 1), 'surface')))
  return editor
}

/**
 * Closes every editor opened here, each of which measures text for the whole program meanwhile.
 * Each test file runs this in its own `afterAll`: one set up here would reach only the first file.
 */
export async function closeEditors(): Promise<void> {
  for (const editor of opened.splice(0)) {
    // oxlint-disable-next-line no-await-in-loop -- its journal is closed before its folder goes
    await editor.pictures.dispose()
    editor.dispose()
  }
}

/** A document with one layer that shows a stored PNG. */
export function pictureDocument(
  width = 300,
  height = 280,
  layer: Partial<SceneNode> = {},
  fill: Partial<Fill> = {}
): Painted {
  const editor = openEditor()
  const pageId = editor.graph.getPages()[0].id
  const original = patternPixels(width, height)
  const hash = editor.storeImage(new Uint8Array(encodePNG(original)))
  const node = editor.graph.createNode('RECTANGLE', pageId, {
    name: 'Photo',
    width,
    height,
    fills: [imageFill(hash, fill)],
    ...layer
  })
  return { editor, pageId, node, hash, original }
}

/** Draws one straight stroke through the points, as a pen would. */
export function drawStroke(
  editor: Editor,
  points: [number, number][],
  options: StrokeOptions = RED
): void {
  const stroke = expectDefined(editor.pictures.session, 'open picture').beginStroke(options)
  for (const [x, y] of points) stroke.add([{ x, y, pressure: 1 }])
  stroke.end()
}

export const shownHash = (editor: Editor, id: string): string =>
  expectDefined(editor.graph.getNode(id)?.fills.at(0)?.imageHash, 'picture of the layer')

export const rgbaOf = (grid: TileGrid): Uint8Array => new Uint8Array(grid.toRgba())

export async function savedAndReopened(editor: Editor) {
  const file = await exportFigFile(editor.graph)
  return { file, graph: await parseFigFile(new Uint8Array(file)) }
}
