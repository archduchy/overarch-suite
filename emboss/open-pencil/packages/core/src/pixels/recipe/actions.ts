import { omit } from 'es-toolkit'

import {
  Mask,
  type TileGrid,
  greyFromMask,
  readTwoLines,
  type TwoLines,
  type WorkOptions
} from '@open-pencil/pixels'
import type { LayerRecipe, RecipeMask } from '@open-pencil/scene-graph/pictures'

import type { SessionHost } from '#core/pixels/host'
import type { PictureState } from '#core/pixels/store'

import type { NextPicture, PartStates } from './layer'
import { maskOfPicture, newRecipeMask, partsOf, withoutMask, type RecipeParts } from './parts'
import { cutBetweenLines } from './two-lines'
import { keepUncut, uncutPixels } from './uncut'

/** What can be set for a mask without painting on it. */
export type MaskChange = Partial<Omit<RecipeMask, 'image'>>

/** What a new mask shows: the selected pixels, everything, or nothing. */
export type MaskStart = 'selection' | 'all' | 'nothing'

export interface TwoLinesOptions extends WorkOptions {
  /** Puts the new mask in the place of the one the layer has, which is refused without it. */
  replaceMask?: boolean
}

/** The lines somebody drew, and which colours are on either side when they said so. */
export type DrawnLines = Pick<TwoLines, 'inner' | 'outer'> & Partial<TwoLines>

/** What these actions need from the open picture. */
export interface RecipeSession {
  readonly width: number
  readonly height: number
  readonly name: string
  readonly recipe: LayerRecipe | null
  readonly selection: Mask | null
  readonly states: PartStates
  exclusively: <T>(work: (isUnchanged: () => boolean) => Promise<T>) => Promise<T>
  record: (label: string, next: NextPicture) => void
}

const CHANGED = 'The picture changed while this was being worked out.'
const NO_MASK = 'This layer has no mask.'
const HAS_MASK = 'This layer has a mask already.'

/** Everything about the open layer's picture that is not painted: its mask, and its settings. */
export class RecipeActions {
  constructor(
    private readonly host: SessionHost,
    private readonly session: RecipeSession
  ) {}

  /** The layer's mask as the engine's mask, or null without one. */
  get mask(): Mask | null {
    const grid = this.session.states.mask?.grid
    return this.session.recipe?.mask && grid ? maskOfPicture(grid) : null
  }

  /** Has the layer's picture made from `parts` from now on, as one undo step. */
  setRecipe(label: string, parts: RecipeParts, options: WorkOptions = {}): Promise<void> {
    return this.session.exclusively((isUnchanged) =>
      this.finish(label, parts, [], isUnchanged, options)
    )
  }

  /** Gives the layer a mask that hides nothing, everything, or what is not selected. */
  addMask(from: MaskStart, options: WorkOptions = {}): Promise<void> {
    return this.session.exclusively(async (isUnchanged) => {
      if (this.session.recipe?.mask) throw new Error(HAS_MASK)
      const { width, height, selection } = this.session
      if (from === 'selection' && !selection) throw new Error('Nothing is selected.')
      const mask =
        from === 'nothing'
          ? new Mask(width, height)
          : (from === 'selection' && selection) || Mask.all(width, height)
      const image = this.host.store.add(greyFromMask(mask))
      const parts = { ...this.parts, mask: newRecipeMask(image.name) }
      await this.finish('Add mask', parts, [image], isUnchanged, options)
    })
  }

  /** Changes what is set for the mask, such as how soft its edge is. */
  setMask(label: string, change: MaskChange, options: WorkOptions = {}): Promise<void> {
    return this.session.exclusively((isUnchanged) =>
      this.finish(
        label,
        { ...this.parts, mask: { ...this.maskOrFail, ...change } },
        [],
        isUnchanged,
        options
      )
    )
  }

  /** Changes the mask itself, as when it is turned round. Its settings stay. */
  changeMask(
    label: string,
    change: (mask: Mask) => Mask | Promise<Mask>,
    options: WorkOptions = {}
  ): Promise<void> {
    return this.session.exclusively(async (isUnchanged) => {
      const set = this.maskOrFail
      const { mask: before } = this.session.states
      if (!before?.grid) throw new Error(NO_MASK)
      const mask = await change(maskOfPicture(before.grid))
      options.signal?.throwIfAborted()
      if (mask.width !== this.session.width || mask.height !== this.session.height) {
        throw new RangeError('The mask has another size than the picture.')
      }
      const image = this.host.store.add(greyFromMask(mask), before)
      const parts = { ...this.parts, mask: { ...set, image: image.name } }
      await this.finish(label, parts, [image], isUnchanged, options)
    })
  }

  /** Works the mask into the layer's own pixels for good. */
  applyMask(options: WorkOptions = {}): Promise<void> {
    return this.session.exclusively(async (isUnchanged) => {
      if (!this.session.recipe?.mask) throw new Error(NO_MASK)
      const grid = await this.host.results.make(this.parts, this.session.recipe, options)
      this.check(isUnchanged, options)
      const source = this.host.store.add(grid, this.session.states.source)
      const states = { source, mask: null }
      this.session.record('Apply mask', { hash: source.name, recipe: null, states, made: [source] })
    })
  }

  /** Takes the mask off, so everything it hid shows again, in the colours it had before a cut. */
  removeMask(): Promise<void> {
    return this.session.exclusively(async (isUnchanged) => {
      if (!this.session.recipe?.mask) throw new Error(NO_MASK)
      const { parts } = this
      const uncut = await uncutPixels(parts, this.host.results)
      this.check(isUnchanged, {})
      const { name: source, made } = keepUncut(this.host.store, uncut)
      await this.finish('Remove mask', { ...withoutMask(parts), source }, made, isUnchanged, {})
    })
  }

  /** The layer's pixels before anything was cut out of them, painted on as they are now. */
  async uncutPixels(): Promise<TileGrid> {
    return (await uncutPixels(this.parts, this.host.results)).grid
  }

  /**
   * Cuts the layer out between an inner and an outer line: a new mask with a fine edge, and colours
   * there that are free of the background. It works on the layer's own pixels, whatever hides them.
   */
  cutTwoLines(
    lines: DrawnLines,
    { replaceMask = false, ...options }: TwoLinesOptions = {}
  ): Promise<void> {
    return this.session.exclusively(async (isUnchanged) => {
      if (this.session.recipe?.mask && !replaceMask) throw new Error(HAS_MASK)
      const { source } = this.session.states
      const uncut = await uncutPixels(this.parts, this.host.results)
      const { colors, mask } = await cutBetweenLines(
        this.host.strokeWorkers(),
        uncut.grid,
        readTwoLines(lines),
        options
      )
      const { store } = this.host
      const pixels = store.add(colors, source)
      const image = store.add(greyFromMask(mask))
      const { name: from, made } = keepUncut(store, uncut)
      const parts = {
        ...this.parts,
        source: pixels.name,
        mask: newRecipeMask(image.name),
        cut: { from, made: pixels.name }
      }
      await this.finish('Cut out with lines', parts, [pixels, image, ...made], isUnchanged, options)
    })
  }

  private get maskOrFail(): RecipeMask {
    const mask = this.session.recipe?.mask
    if (!mask) throw new Error(NO_MASK)
    return mask
  }

  /** What the layer is made from now. One without a recipe is only its own picture. */
  private get parts(): RecipeParts {
    const { recipe, name } = this.session
    return recipe ? partsOf(recipe) : { source: name }
  }

  private check(isUnchanged: () => boolean, { signal }: WorkOptions): void {
    signal?.throwIfAborted()
    if (!isUnchanged()) throw new Error(CHANGED)
  }

  /**
   * Works out what `parts` make, then has the layer show it. Nothing changes until then. To be
   * called at once after `made` were added, as memory lets go of what nothing names.
   */
  private async finish(
    label: string,
    parts: RecipeParts,
    made: readonly PictureState[],
    isUnchanged: () => boolean,
    options: WorkOptions
  ): Promise<void> {
    const { store, results } = this.host
    const { source, mask, cut } = parts
    const names = [source, mask?.image, cut?.from, cut?.made]
    const needed = names.flatMap((name) => store.get(name ?? '') ?? [])
    const release = store.reserve([...made, ...needed])
    try {
      const states = this.statesOf(parts)
      if (isPlain(parts)) {
        await results.pixelsOf(parts.source)
        this.check(isUnchanged, options)
        this.session.record(label, { hash: states.source.name, recipe: null, states, made })
        return
      }
      const grid = await results.make(parts, this.session.recipe, options)
      this.check(isUnchanged, options)
      const recipe = results.add(parts, this.session.recipe)
      const result = store.get(recipe.shown)
      if (result) store.setPixels(result, grid)
      const all = result ? [...made, result] : made
      this.session.record(label, { hash: recipe.shown, recipe, states, made: all })
    } catch (error) {
      for (const state of made) if (store.get(state.name) === state) store.forget(state)
      throw error
    } finally {
      release()
    }
  }

  private statesOf({ source, mask }: RecipeParts): PartStates {
    const { store } = this.host
    const pixels = store.get(source)
    const image = mask ? store.get(mask.image) : null
    if (!pixels || image === undefined) throw new Error('A picture of this layer is missing.')
    if (image && (image.width !== pixels.width || image.height !== pixels.height)) {
      throw new RangeError('The mask has another size than the picture.')
    }
    return { source: pixels, mask: image }
  }
}

/** Whether nothing is done to the source, so the layer shows it without a recipe. */
const isPlain = (parts: RecipeParts): boolean =>
  Object.values<unknown>(omit(parts, ['source', 'original', 'cut'])).every(
    (part) => part === undefined
  )
