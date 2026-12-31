import type { TileGrid, WorkOptions, WorkerPool } from '@open-pencil/pixels'
import type { LayerRecipe } from '@open-pencil/scene-graph/pictures'

import type { PictureMaking, PictureState, PictureStore } from '#core/pixels/store'

import { maskSettingsOf, recipeFrom, type RecipeParts } from './parts'
import { makeResult, resultNow, type KnownResult, type ResultInputs } from './result'

/** Up to this many tiles are worked out at once, while the person waits for nothing. */
const AT_ONCE = 16

/**
 * The finished pictures of one document's recipes. Each is kept by name like any painted picture,
 * but can be made again from its recipe, so memory lets go of it first.
 */
export class RecipeResults {
  constructor(
    private readonly store: PictureStore,
    private readonly workers: () => WorkerPool | null,
    /** Gets a picture's state, the document's own files read when they are first needed. */
    private readonly stateOf: (name: string) => Promise<PictureState | null>
  ) {}

  /**
   * Names what `parts` make, whose pictures are all in the store, and gives its recipe. Its pixels
   * come with it when little changed since `before`; otherwise once something asks for them.
   */
  add(parts: RecipeParts, before: LayerRecipe | null = null): LayerRecipe {
    const source = this.store.get(parts.source)
    if (!source) throw new Error('The pixels of this layer are missing.')
    const previous = before ? this.store.get(before.shown) : undefined
    const state = this.store.addLater(this.makingOf(parts, before), source, previous)
    const inputs = this.inputsHere(parts)
    const known = before && this.knownHere(before)
    const grid = inputs && resultNow(inputs, known, AT_ONCE)
    if (grid) this.store.setPixels(state, grid)
    return recipeFrom(parts, state.name)
  }

  private makingOf(parts: RecipeParts, before: LayerRecipe | null): PictureMaking {
    const from = [parts.source, ...(parts.mask ? [parts.mask.image] : [])]
    return { from, make: (signal) => this.make(parts, before, { signal }) }
  }

  /** The finished picture of a recipe in this document; null when a part of it is gone. */
  async pixels(recipe: LayerRecipe): Promise<TileGrid | null> {
    const source = await this.stateOf(recipe.source)
    if (!source) return null
    this.store.addMade(recipe.shown, this.makingOf(recipe, null), source)
    return this.store.pixels(recipe.shown)
  }

  /** The pixels of what `parts` make. */
  async make(
    parts: RecipeParts,
    before: LayerRecipe | null = null,
    options: WorkOptions = {}
  ): Promise<TileGrid> {
    const [source, mask] = await Promise.all([
      this.pixelsOf(parts.source),
      parts.mask ? this.pixelsOf(parts.mask.image) : null
    ])
    const settings = parts.mask ? maskSettingsOf(parts.mask) : null
    const known = before && this.knownHere(before)
    return makeResult(this.workers(), { source, mask, settings }, known, options)
  }

  /** The finished picture of `recipe` at once; null when its parts are not in memory. */
  nowOf(recipe: LayerRecipe): TileGrid | null {
    const held = this.store.get(recipe.shown)?.grid
    if (held) return held
    const inputs = this.inputsHere(recipe)
    return inputs && resultNow(inputs)
  }

  /** What `parts` are, when all of it is in memory. */
  inputsHere({ source, mask }: RecipeParts): ResultInputs | null {
    const pixels = this.store.get(source)?.grid
    if (!pixels) return null
    if (!mask) return { source: pixels, mask: null, settings: null }
    const grey = this.store.get(mask.image)?.grid
    return grey ? { source: pixels, mask: grey, settings: maskSettingsOf(mask) } : null
  }

  /** A finished picture with what it was made from, when all of it is in memory. */
  knownHere(recipe: LayerRecipe): KnownResult | null {
    const grid = this.store.get(recipe.shown)?.grid
    const inputs = grid && this.inputsHere(recipe)
    return inputs ? { ...inputs, grid } : null
  }

  /** The pixels of one picture, read back or from its file when they are not in memory. */
  async pixelsOf(name: string): Promise<TileGrid> {
    const state = await this.stateOf(name)
    const grid = state?.grid ?? (state ? await this.store.pixels(name) : null)
    if (!grid) throw new Error('A picture this layer is made from could not be read.')
    return grid
  }
}
