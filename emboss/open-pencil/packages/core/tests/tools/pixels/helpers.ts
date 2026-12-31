import { expect } from 'bun:test'

import { getTool, refused } from '#core-tests/helpers/tools'
import {
  closeEditors,
  imageFill,
  openEditor,
  pictureDocument,
  savedAndReopened,
  shownHash
} from '#core-tests/pixels/helpers'
import { toUint8Array } from 'js-base64'

import { TileGrid, decodePNG, encodePNG } from '@open-pencil/pixels'
import { limitFollowedDrawing, type SceneNode } from '@open-pencil/scene-graph'
import { computeImageHash } from '@open-pencil/scene-graph/images'
import { expectDefined } from '@open-pencil/test-support/assert'

import type { Editor } from '#core/editor'
import { FigmaAPI } from '#core/figma-api'
import { headlessRenderNodes } from '#core/io/formats/raster/headless'
import { decodePicture } from '#core/pixels/decode'

export { closeEditors, getTool, openEditor, refused }

/** What the pixel tools answer with, as far as the tests read it. */
export interface Answer {
  [field: string]: unknown
}

export function figmaFor(editor: Editor): FigmaAPI {
  const figma = new FigmaAPI(editor.graph)
  figma.exportImage = (ids, options) =>
    headlessRenderNodes(editor.graph, options.pageId ?? figma.currentPageId, ids, options)
  return figma
}

type LayerArgs = Parameters<typeof pictureDocument>

export function setup(width = 64, height = 48, layer?: LayerArgs[2], fill?: LayerArgs[3]) {
  const document = pictureDocument(width, height, layer, fill)
  const figma = figmaFor(document.editor)
  /** Calls a tool as the app does: one call is one undo step. */
  const call = async (name: string, args: Record<string, unknown>) => {
    const result = await document.editor.recordEditAsync({ label: name }, async () =>
      getTool(name).execute(figma, args)
    )
    // eslint-disable-next-line typescript/no-unsafe-type-assertion -- Every pixel tool answers an object.
    return result as Answer
  }
  return { ...document, figma, call, id: document.node.id }
}

/** The pixels a layer shows, from the bytes a reader of the document gets. */
export async function shownPixels(editor: Editor, id: string): Promise<TileGrid> {
  const bytes = expectDefined(editor.graph.images.get(shownHash(editor, id)), 'picture file')
  return expectDefined(await decodePicture(bytes, null), 'pixels')
}

export const rgba = (grid: TileGrid): Uint8Array => new Uint8Array(grid.toRgba())

/** The pixels of the layer named `name` after saving and opening the file again. */
export async function reopenedPixels(editor: Editor, name: string): Promise<TileGrid> {
  const { graph } = await savedAndReopened(editor)
  const node = expectDefined(
    [...graph.getAllNodes()].find((found) => found.name === name),
    name
  )
  const hash = expectDefined(node.fills.at(0)?.imageHash, 'picture')
  const bytes = expectDefined(graph.images.get(hash), 'saved file')
  return expectDefined(await decodePicture(bytes, null), 'saved pixels')
}

/** Makes the document a shared one, as joining a board does. */
export function share(editor: Editor): void {
  limitFollowedDrawing(editor.graph, { mayDraw: () => true, mayKeep: () => true })
}

type PixelAt = (x: number, y: number) => readonly [number, number, number, number]

/** A picture layer on a frame, with the pixels `at` gives, and the frame's own drawing. */
export function drawn(width: number, height: number, at: PixelAt, layer: Partial<SceneNode> = {}) {
  const { editor, pageId, figma, call: callTool } = setup(8, 8)
  const rgba = Uint8ClampedArray.from({ length: width * height * 4 }, (_, i) => {
    const pixel = i >> 2
    return at(pixel % width, Math.floor(pixel / width))[i & 3]
  })
  const file = encodePNG(TileGrid.fromRgba(rgba, width, height))
  // Named by its content, as in the app: the renderer keeps pictures by this name.
  const hash = computeImageHash(file)
  editor.graph.images.set(hash, file)
  const frame = editor.graph.createNode('FRAME', pageId, { name: 'Stage', width: 200, height: 200 })
  const { id } = editor.graph.createNode('RECTANGLE', frame.id, {
    name: 'Cut',
    x: 20,
    y: 30,
    width,
    height,
    fills: [imageFill(hash)],
    ...layer
  })
  const call = (name: string, args: Record<string, unknown>) => callTool(name, { id, ...args })
  /** The frame as it looks, as RGBA. */
  const look = async () => {
    const image = await callTool('export_image', { ids: [frame.id], scale: 1 })
    const grid = await decodePNG(toUint8Array(String(image.base64)))
    return new Uint8Array(grid.toRgba())
  }
  return { editor, figma, call, id, look, frameId: frame.id }
}

/** The largest difference between two pictures of one size, and how many values differ at all. */
export function difference(a: Uint8Array, b: Uint8Array): { most: number; count: number } {
  expect(a.length).toBe(b.length)
  let most = 0
  let count = 0
  for (let i = 0; i < a.length; i++) {
    const gap = Math.abs(a[i] - b[i])
    if (gap > 0) count++
    if (gap > most) most = gap
  }
  return { most, count }
}

/** Checks that a tool refuses a call on the layer, and says `why`. */
export async function refuses(
  { figma, id }: { figma: FigmaAPI; id: string },
  name: string,
  args: Record<string, unknown>,
  why: string
): Promise<void> {
  const { error } = await refused(() => getTool(name).execute(figma, { id, ...args }))
  expect(error).toContain(why)
}
