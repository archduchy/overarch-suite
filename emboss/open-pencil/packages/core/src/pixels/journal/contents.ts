import type { LayerRecipe } from '@open-pencil/scene-graph/pictures'

/**
 * A name for what `recipe` makes, by which the same is found again though its pictures have other
 * names. `source` and `mask` are the names their pixels give them, or their own where those are not
 * known.
 */
export function contentOfRecipe(
  recipe: LayerRecipe,
  source = recipe.source,
  image = recipe.mask?.image
): string {
  const { mask, pad, bend, steps, look } = recipe
  const hides = mask && [image, mask.on, mask.density, mask.feather, mask.linked]
  return JSON.stringify([source, hides, pad, bend, steps, look])
}
