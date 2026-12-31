import { encodePNG, TileGrid } from '@open-pencil/pixels'
import type { SceneGraph, SceneNode } from '@open-pencil/scene-graph'
import { computeImageHash } from '@open-pencil/scene-graph/images'
import {
  listedImages,
  recipeChanges,
  recipeOf,
  type LayerRecipe
} from '@open-pencil/scene-graph/pictures'
import { expectDefined } from '@open-pencil/test-support/assert'

import { imageFill } from '../pixels/helpers'

export const SIZE = 40

/** A picture no other `seed` gives, see-through in places, with a colour under every pixel. */
export function seededPicture(seed: number, width = SIZE, height = SIZE): Uint8Array<ArrayBuffer> {
  const rgba = new Uint8Array(width * height * 4)
  for (let at = 0; at < width * height; at++)
    rgba.set([(at * 3 + seed * 17) % 256, (at * 5) % 256, seed, (at * 7 + seed) % 256], at * 4)
  return new Uint8Array(encodePNG(TileGrid.fromRgba(rgba, width, height)))
}

export function store(graph: SceneGraph, bytes: Uint8Array): string {
  const name = computeImageHash(bytes)
  graph.images.set(name, bytes)
  return name
}

/** The pictures of a layer with a mask, by what they are for, and their bytes. */
export interface MaskedPictures {
  original: Uint8Array
  source: Uint8Array
  mask: Uint8Array
  shown: Uint8Array
}

export const maskedPictures = (seed: number): MaskedPictures => ({
  original: seededPicture(seed),
  source: seededPicture(seed + 1),
  mask: seededPicture(seed + 2),
  shown: seededPicture(seed + 3)
})

export const MASK_SETTINGS = { on: true, density: 0.75, feather: 3.5, linked: false }

/** The recipe of a painted layer with a mask, whose pictures are put into the document. */
export function maskRecipe(graph: SceneGraph, pictures: MaskedPictures): LayerRecipe {
  const parts = {
    shown: store(graph, pictures.shown),
    source: store(graph, pictures.source),
    original: store(graph, pictures.original),
    mask: { image: store(graph, pictures.mask), ...MASK_SETTINGS }
  }
  return { version: 1, ...parts, images: listedImages(parts) }
}

/** Gives a layer that shows a picture the recipe, as painting on it would. */
export function setRecipe(graph: SceneGraph, id: string, recipe: LayerRecipe): void {
  const node = expectDefined(graph.getNode(id), 'layer')
  graph.updateNode(id, recipeChanges(node, 0, imageFill(recipe.shown), recipe))
}

/** A new layer that shows what a mask leaves of a painted photo. */
export function maskedLayer(
  graph: SceneGraph,
  parentId: string,
  pictures: MaskedPictures,
  layer: Partial<SceneNode> = {}
): SceneNode {
  const recipe = maskRecipe(graph, pictures)
  const node = graph.createNode('RECTANGLE', parentId, {
    name: 'Photo',
    width: SIZE,
    height: SIZE,
    fills: [imageFill(expectDefined(recipe.original, 'original'))],
    ...layer
  })
  setRecipe(graph, node.id, recipe)
  return expectDefined(graph.getNode(node.id), 'layer')
}

/** What tells the bytes of each picture from any other's. */
export const digestsOf = (pictures: MaskedPictures): Record<keyof MaskedPictures, string> => ({
  original: computeImageHash(pictures.original),
  source: computeImageHash(pictures.source),
  mask: computeImageHash(pictures.mask),
  shown: computeImageHash(pictures.shown)
})

/** The digests of the bytes the document has for each part of a layer's recipe. */
export function picturesOf(graph: SceneGraph, node: SceneNode): ReturnType<typeof digestsOf> {
  const recipe = expectDefined(recipeOf(node), 'recipe')
  const bytes = (name: string | undefined) =>
    computeImageHash(
      new Uint8Array(expectDefined(graph.images.get(expectDefined(name, 'name')), 'picture'))
    )
  return {
    original: bytes(recipe.original),
    source: bytes(recipe.source),
    mask: bytes(recipe.mask?.image),
    shown: bytes(recipe.shown)
  }
}

export const layerNamed = (graph: SceneGraph, name: string): SceneNode =>
  expectDefined(
    [...graph.getAllNodes()].find((node) => node.name === name),
    `layer "${name}"`
  )

/** Whether `bytes` hold `part` anywhere. */
export const holdsBytes = (bytes: Uint8Array, part: Uint8Array): boolean =>
  Buffer.from(bytes).includes(Buffer.from(part))
