import { applyEdit, type TileEdit, type TileGrid } from '@open-pencil/pixels'
import type { SceneGraph, SceneNode } from '@open-pencil/scene-graph'
import { tryParseColor } from '@open-pencil/scene-graph/color'
import {
  pictureChanges,
  pictureOriginalOf,
  recipeChanges,
  type LayerRecipe
} from '@open-pencil/scene-graph/pictures'

import type { FigmaAPI } from '#core/figma-api'
import { graphOf } from '#core/figma-api/graph'
import { openPictureOf } from '#core/pixels/open-sessions'
import { pictureRefusal } from '#core/pixels/placement'
import {
  isSameLayerPicture,
  layerPictureOf,
  partIn,
  partsOf,
  withPart,
  type LayerPicture,
  type RecipeParts
} from '#core/pixels/recipe/parts'
import { keepUncut, uncutPixels } from '#core/pixels/recipe/uncut'
import type { PictureState, PictureStore } from '#core/pixels/store'
import { NodeNotFoundError, ToolRefusedError } from '#core/tools/schema'

import { pixelsNamed, workshopOf } from './workshop'

/** A layer that shows a picture. */
export interface Target {
  graph: SceneGraph
  node: SceneNode
  picture: LayerPicture
}

export const NO_MASK = 'This layer has no mask. Use layer_mask with action "add" to give it one.'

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
  const picture = layerPictureOf(node)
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

/** What of a layer a call reads: what shows, the picture without its mask, or the mask. */
export type ReadPart = 'shown' | 'picture' | 'mask'

/** The pixels of a layer's picture as they are now. They are shared: clone before changing them. */
export async function pixelsOf(
  { graph, node, picture }: Target,
  part: ReadPart = 'picture'
): Promise<TileGrid> {
  const { recipe } = picture
  if (!recipe) {
    if (part === 'mask') throw new ToolRefusedError(NO_MASK)
    const open = openPictureOf(graph)
    return open?.nodeId === node.id ? open.session.grid : pixelsNamed(graph, picture.hash)
  }
  const name = part === 'shown' ? recipe.shown : partIn(picture, part === 'mask' ? part : 'source')
  if (!name) throw new ToolRefusedError(NO_MASK)
  return pixelsNamed(graph, name)
}

const CHANGED = 'The picture changed while it was being edited. Try again.'

/** The target once more, after something was waited for; refuses when its picture changed. */
export function sameTarget(figma: FigmaAPI, { node, picture }: Target): Target {
  const now = editableTarget(figma, node.id)
  if (!isSameLayerPicture(now.picture, picture)) throw new ToolRefusedError(CHANGED)
  return now
}

/** What a layer is made from now. One without a recipe is only its own picture. */
export const partsNow = ({ hash, recipe }: LayerPicture): RecipeParts =>
  recipe ? partsOf(recipe) : { source: hash }

/**
 * Has the layer show what `parts` make, whose pictures are all kept already. `made` are those made
 * for this, which go again when it comes to nothing. `place` adds what else of the layer changes in
 * the same step. Gives the name of what it shows from then on.
 */
export async function showParts(
  figma: FigmaAPI,
  before: Target,
  parts: RecipeParts,
  made: readonly PictureState[],
  place: (node: SceneNode, index: number) => Partial<SceneNode> = () => ({})
): Promise<string> {
  const { graph, node, picture } = before
  const { store, results, stateOf } = workshopOf(graph)
  const fresh = [...made]
  // Nothing names them until the layer shows them, and memory lets go of what nothing names.
  const releases = [store.reserve(made)]
  try {
    const { original: _original, cut: _cut, source, ...work } = parts
    const isPlain = Object.values<unknown>(work).every((part) => part === undefined)
    let recipe: LayerRecipe | null = null
    if (!isPlain) {
      const grid = await results.make(parts, picture.recipe)
      await stateOf(source)
      const first = pictureOriginalOf(node, picture.fill) ?? originalName(store, picture)
      recipe = results.add(first ? { original: first, ...parts } : parts, picture.recipe)
      const result = store.get(recipe.shown)
      if (result) {
        store.setPixels(result, grid)
        fresh.push(result)
        releases.push(store.reserve([result]))
      }
    }
    // Their files are made now, piece by piece, rather than in the middle of the next frame.
    await store.prepare(recipe?.images ?? [source])
    const { node: current, picture: now } = sameTarget(figma, before)
    const shown = recipe?.shown ?? source
    const { fills, ...placed } = place(current, now.index)
    const fill = { ...(fills?.[now.index] ?? now.fill), imageHash: shown }
    const original = pictureOriginalOf(current, now.fill) ?? originalName(store, now)
    graph.updateNode(node.id, {
      ...placed,
      ...(recipe
        ? recipeChanges(current, now.index, fill, recipe)
        : pictureChanges(current, now.index, fill, original))
    })
    return shown
  } catch (error) {
    for (const state of fresh) if (store.get(state.name) === state) store.forget(state)
    throw error
  } finally {
    for (const release of releases) release()
  }
}

/** The picture a layer had before anything was done to it, when that is what it is made from. */
function originalName(store: PictureStore, picture: LayerPicture): string | null {
  const { source } = partsNow(picture)
  return store.has(source) ? null : source
}

/**
 * Changes a layer's picture: `change` edits a copy of its pixels, and the layer then shows that
 * as its next state, with its mask as before. `isCleanup` is for one that betters the edge a cut-out
 * left, so the next cut starts without it. Whether anything changed.
 */
export async function changePicture(
  figma: FigmaAPI,
  id: string,
  change: (grid: TileGrid) => TileEdit[] | Promise<TileEdit[]>,
  { isCleanup = false }: { isCleanup?: boolean } = {}
): Promise<{ changed: boolean; from: string; to: string }> {
  const before = editableTarget(figma, id)
  const pixels = await pixelsOf(before)
  // The person can have started to paint, or changed the picture, while it was read.
  const target = sameTarget(figma, before)
  const { picture } = target
  const grid = pixels.clone()
  const edits = await change(grid)
  for (const edit of edits) applyEdit(grid, edit, 'redo')
  if (edits.every((edit) => edit.after.size === 0)) {
    return { changed: false, from: picture.hash, to: picture.hash }
  }
  const { store, results } = workshopOf(target.graph)
  const parts = partsNow(picture)
  const uncut = isCleanup && parts.cut ? await uncutPixels(parts, results) : null
  const state = store.add(grid, store.get(parts.source))
  const kept = uncut && keepUncut(store, uncut)
  const next = withPart(parts, 'source', state.name)
  if (kept) next.cut = { from: kept.name, made: state.name }
  const made = [state, ...(kept?.made ?? [])]
  return { changed: true, from: picture.hash, to: await showParts(figma, target, next, made) }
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
