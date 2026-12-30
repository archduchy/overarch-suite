import { applyEdit, type TileEdit, type TileGrid } from '@open-pencil/pixels'
import type { SceneGraph, SceneNode } from '@open-pencil/scene-graph'
import { tryParseColor } from '@open-pencil/scene-graph/color'
import { pictureChanges, pictureOriginalOf } from '@open-pencil/scene-graph/pictures'

import type { FigmaAPI } from '#core/figma-api'
import { graphOf } from '#core/figma-api/graph'
import { decodePicture } from '#core/pixels/decode'
import { pictureStoreOf } from '#core/pixels/images'
import { openPictureOf } from '#core/pixels/open-sessions'
import { ensurePictureStore } from '#core/pixels/open-store'
import { pictureFillOf, pictureRefusal, type PictureFill } from '#core/pixels/placement'
import { NodeNotFoundError, ToolRefusedError } from '#core/tools/schema'

/** A layer that shows a picture. */
export interface Target {
  graph: SceneGraph
  node: SceneNode
  picture: PictureFill
}

const PAINTING =
  'The person is painting in this picture right now. Try again once their stroke is done.'

export function refusePainting(graph: SceneGraph, id: string): void {
  const open = openPictureOf(graph)
  if (open?.nodeId === id && open.drawing) throw new ToolRefusedError(PAINTING)
}

export function pictureTarget(figma: FigmaAPI, id: string): Target {
  const graph = graphOf(figma)
  const node = graph.getNode(id)
  if (!node) throw new NodeNotFoundError(id)
  const picture = pictureFillOf(node)
  if (!picture) {
    throw new ToolRefusedError(
      `"${node.name}" (${id}) shows no picture. Use edit_picture: "new" makes an empty one, ` +
        '"from_layers" turns layers into one.'
    )
  }
  return { graph, node, picture }
}

/** A picture that may be changed now. */
export function editableTarget(figma: FigmaAPI, id: string): Target {
  const target = pictureTarget(figma, id)
  const refusal = pictureRefusal(target.graph, id)
  if (refusal) throw new ToolRefusedError(refusal)
  refusePainting(target.graph, id)
  return target
}

/** Decoded files, so a picture is not decoded again for every call. */
const decoded = new WeakMap<Uint8Array, TileGrid>()

/** The pixels a layer shows now. They are shared: clone before changing them. */
export async function pixelsOf({ graph, node, picture }: Target): Promise<TileGrid> {
  const open = openPictureOf(graph)
  if (open?.nodeId === node.id) return open.session.grid
  const painted = await pictureStoreOf(graph)?.pixels(picture.hash)
  if (painted) return painted
  const bytes = graph.images.get(picture.hash)
  if (!bytes) throw new ToolRefusedError('The picture is missing from this document.')
  const known = decoded.get(bytes)
  if (known) return known
  const grid = await decodePicture(bytes, null)
  if (!grid) throw new ToolRefusedError('The picture could not be read.')
  decoded.set(bytes, grid)
  return grid
}

/**
 * Changes a layer's picture: `change` edits a copy of its pixels, and the layer then shows that
 * as its next state. Whether anything changed.
 */
export async function changePicture(
  figma: FigmaAPI,
  id: string,
  change: (grid: TileGrid) => TileEdit[]
): Promise<{ changed: boolean; from: string; to: string }> {
  const before = editableTarget(figma, id)
  const pixels = await pixelsOf(before)
  // The person can have started to paint, or changed the picture, while it was read.
  const { graph, node, picture } = editableTarget(figma, id)
  if (picture.hash !== before.picture.hash) {
    throw new ToolRefusedError('The picture changed while it was being read. Try again.')
  }
  const grid = pixels.clone()
  const edits = change(grid)
  for (const edit of edits) applyEdit(grid, edit, 'redo')
  const same = { changed: false, from: picture.hash, to: picture.hash }
  if (edits.every((edit) => edit.after.size === 0)) return same

  const { store } = ensurePictureStore(graph)
  const previous = store.get(picture.hash)
  const state = store.add(grid, previous)
  // Its file is made now, piece by piece, rather than in the middle of the next frame.
  await store.prepare([state.name])
  refusePainting(graph, id)
  const current = graph.getNode(node.id)
  if (!current || pictureFillOf(current)?.hash !== picture.hash) {
    throw new ToolRefusedError('The picture changed while it was being edited. Try again.')
  }
  const fill = { ...picture.fill, imageHash: state.name }
  const original =
    pictureOriginalOf(current, picture.fill) ?? (store.has(picture.hash) ? null : picture.hash)
  graph.updateNode(node.id, pictureChanges(current, picture.index, fill, original))
  return { changed: true, from: picture.hash, to: state.name }
}

/** A colour as text writes it, as a picture's bytes: red, green, blue, and alpha from 0 to 1. */
export function paintColor(text: string | undefined, what: string) {
  if (text === undefined) throw new ToolRefusedError(`"${what}" needs a color, such as #1E90FF.`)
  const color = tryParseColor(text, 'srgb')
  if (!color) throw new ToolRefusedError(`"${text}" is not a color; write one such as #1E90FF.`)
  const byte = (share: number) => Math.round(Math.min(1, Math.max(0, share)) * 255)
  const rgb: [number, number, number] = [byte(color.r), byte(color.g), byte(color.b)]
  return { rgb, alpha: color.a }
}

/** An argument an action needs, though others of the same tool do without it. */
export function needed<T>(value: T | undefined, name: string, action: string): T {
  if (value === undefined) throw new ToolRefusedError(`"${action}" needs ${name}.`)
  return value
}
