import type * as v from 'valibot'

import { Mask, greyFromMask } from '@open-pencil/pixels'
import type { SceneGraph } from '@open-pencil/scene-graph'
import { paintOrder } from '@open-pencil/scene-graph/layout'
import { clippedChildren } from '@open-pencil/scene-graph/masks'
import { withClipToBelow, type RecipeMask } from '@open-pencil/scene-graph/pictures'

import { assertNodeEditable } from '#core/editor/capabilities'
import type { FigmaAPI } from '#core/figma-api'
import { graphOf } from '#core/figma-api/graph'
import {
  layerPictureOf,
  maskOfPicture,
  newRecipeMask,
  withoutMask,
  type RecipeParts
} from '#core/pixels/recipe/parts'
import { keepUncut, uncutPixels } from '#core/pixels/recipe/uncut'
import type { layerMaskInputSchema } from '#core/tools/pixels/schema'
import { NodeNotFoundError, ToolRefusedError } from '#core/tools/schema'

import { cutOut } from './cutout'
import { selectionOf } from './selection'
import {
  NO_MASK,
  editableTarget,
  partsNow,
  pixelsOf,
  sameTarget,
  showParts,
  type Target
} from './target'
import { workshopOf } from './workshop'

type Args = v.InferOutput<typeof layerMaskInputSchema>

const HAS_MASK =
  'This layer has a mask already. Give replace_mask: true to put the new one in its place.'

const nodeOf = (graph: SceneGraph, id: string) => {
  const node = graph.getNode(id)
  if (!node) throw new NodeNotFoundError(id)
  return node
}

/** The layer another one is clipped to, or null when it is drawn whole. */
function baseOf(graph: SceneGraph, id: string): string | null {
  const { parentId } = nodeOf(graph, id)
  const parent = parentId ? graph.getNode(parentId) : undefined
  const over = parent && clippedChildren(graph, paintOrder(parent))?.over
  if (!over) return null
  for (const [base, clipped] of over) if (clipped.includes(id)) return base
  return null
}

/** What hides parts of a layer now. */
function describe(graph: SceneGraph, id: string) {
  const node = nodeOf(graph, id)
  const mask = layerPictureOf(node)?.recipe?.mask
  const base = baseOf(graph, id)
  return {
    id,
    mask: mask ? { on: mask.on, density: mask.density, feather: mask.feather } : null,
    clipped_to: base ? { id: base, name: nodeOf(graph, base).name } : null
  }
}

function clip(graph: SceneGraph, id: string, isClipped: boolean): void {
  assertNodeEditable(graph, id)
  const node = nodeOf(graph, id)
  const before = node.pluginData
  graph.updateNode(id, { pluginData: withClipToBelow(node, isClipped) })
  if (!isClipped || baseOf(graph, id)) return
  graph.updateNode(id, { pluginData: before })
  throw new ToolRefusedError(
    'There is no layer below this one to clip it to. Move it above the layer it should lie in with ' +
      'reparent_node or arrange; a mask layer is none.'
  )
}

const maskOrRefuse = ({ picture }: Target): RecipeMask => {
  const mask = picture.recipe?.mask
  if (!mask) throw new ToolRefusedError(NO_MASK)
  return mask
}

/** Shows the layer with another mask picture; the settings are those of `set`. */
async function withMask(figma: FigmaAPI, target: Target, mask: Mask, set?: RecipeMask) {
  const { graph } = sameTarget(figma, target)
  const { store } = workshopOf(graph)
  const image = store.add(greyFromMask(mask), set && store.get(set.image))
  const settings = set ? { ...set, image: image.name } : newRecipeMask(image.name)
  await showParts(figma, target, { ...partsNow(target.picture), mask: settings }, [image])
}

async function add(figma: FigmaAPI, target: Target, args: Args) {
  if (target.picture.recipe?.mask && !args.replace_mask) throw new ToolRefusedError(HAS_MASK)
  const grid = await pixelsOf(target)
  const { width, height } = grid
  const selection = selectionOf(target.graph, args.id, target.picture.hash, grid)
  const start = args.start ?? (selection ? 'selection' : 'all')
  if (start === 'selection' && !selection) {
    throw new ToolRefusedError('Nothing is selected. Use select_pixels first, or start "all".')
  }
  const picked = start === 'nothing' ? new Mask(width, height) : Mask.all(width, height)
  await withMask(figma, target, (start === 'selection' && selection) || picked)
  return { start }
}

function settings({ on, density, feather }: Args) {
  const change = { on, density, feather }
  const given = Object.fromEntries(
    Object.entries(change).filter(([, value]) => value !== undefined)
  )
  if (Object.keys(given).length > 0) return given as Partial<typeof change>
  throw new ToolRefusedError('"set" needs on, density, or feather.')
}

/** Works the mask into the layer's own pixels for good. */
async function apply(figma: FigmaAPI, target: Target) {
  maskOrRefuse(target)
  const shown = await pixelsOf(target, 'shown')
  const { graph } = sameTarget(figma, target)
  const parts = partsNow(target.picture)
  const { store } = workshopOf(graph)
  const source = store.add(shown.clone(), store.get(parts.source))
  await showParts(figma, target, { ...withoutMask(parts), source: source.name }, [source])
}

/** Takes the mask off, so everything it hid shows again, in the colours it had before a cut. */
async function remove(figma: FigmaAPI, target: Target) {
  maskOrRefuse(target)
  const parts = partsNow(target.picture)
  const { store, results } = workshopOf(target.graph)
  const { name: source, made } = keepUncut(store, await uncutPixels(parts, results))
  await showParts(figma, target, { ...withoutMask(parts), source }, made)
}

async function changeMask(figma: FigmaAPI, target: Target, args: Args): Promise<object> {
  const { action } = args
  if (action === 'add') return add(figma, target, args)
  if (action === 'cut_out') {
    if (target.picture.recipe?.mask && !args.replace_mask) throw new ToolRefusedError(HAS_MASK)
    await cutOut(figma, target, args)
    return {}
  }
  const mask = maskOrRefuse(target)
  const parts: RecipeParts = partsNow(target.picture)
  if (action === 'invert') {
    const grid = await pixelsOf(target, 'mask')
    await withMask(figma, target, maskOfPicture(grid).invert(), mask)
  } else if (action === 'apply') await apply(figma, target)
  else if (action === 'remove') await remove(figma, target)
  else await showParts(figma, target, { ...parts, mask: { ...mask, ...settings(args) } }, [])
  return {}
}

export async function runLayerMask(figma: FigmaAPI, args: Args) {
  const graph = graphOf(figma)
  const { action, id } = args
  if (action === 'info') return describe(graph, id)
  if (action === 'clip' || action === 'unclip') {
    clip(graph, id, action === 'clip')
    return describe(graph, id)
  }
  const more = await changeMask(figma, editableTarget(figma, id), args)
  return { ...describe(graph, id), ...more }
}
