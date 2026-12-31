import type { TileGrid } from '@open-pencil/pixels'
import type { LayerRecipe, RecipeMask } from '@open-pencil/scene-graph/pictures'

import type { SessionHost } from '#core/pixels/host'
import { PictureLevels, wholeTiles, type Changed } from '#core/pixels/show/levels'
import type { LivePicture } from '#core/pixels/show/shown'
import type { PictureState } from '#core/pixels/store'

import { LiveResult } from './live'
import { differing, maskSettingsOf, partIn, type LayerPicture, type PartName } from './parts'

/** The pictures a layer's own picture is made from, with their pixels in memory. */
export interface PartStates {
  source: PictureState
  mask: PictureState | null
}

/** What a layer shows, by name: the picture itself and how it was made. */
export type ShownPicture = Pick<LayerPicture, 'hash' | 'recipe'>

/** What a step makes of the layer, whose pictures are all kept already. */
export interface NextPicture extends ShownPicture {
  states: PartStates
  /** Pictures made for it, which go again when it cannot be recorded. */
  made: readonly PictureState[]
}

/**
 * The layer a session paints on: which picture it shows, what that is made from, and what is on
 * screen while one of those is painted on.
 */
export class OpenLayer {
  private view: LiveResult | null = null
  /** The part that is not painted on, for a layer with a mask. */
  private other: PictureLevels | null = null
  private asking = false
  private isClosed = false

  constructor(
    private readonly host: SessionHost,
    private readonly live: LivePicture,
    private readonly part: PartName,
    /** The part that is painted on. */
    private readonly own: PictureLevels,
    public picture: ShownPicture,
    /** Has the layer drawn again. */
    private readonly redraw: () => void
  ) {}

  /** The name of the picture that is painted on. */
  get name(): string {
    return partIn(this.picture, this.part) ?? this.picture.hash
  }

  get recipe(): LayerRecipe | null {
    return this.picture.recipe
  }

  /** Whether what is shown is worked out from more than the painted pixels. */
  get isMade(): boolean {
    return this.view !== null
  }

  /** Follows the layer to another picture. The part's own pixels are there already. */
  enter(picture: ShownPicture, { source, mask }: PartStates): void {
    this.picture = picture
    const other = this.part === 'source' ? mask : source
    const settings = picture.recipe?.mask
    if (!other?.grid || !settings) {
      this.showOwn()
      return
    }
    this.takeOther(other.grid)
    const view = this.viewOf(settings)
    view.setSettings(maskSettingsOf(settings))
    if (this.live.levels !== view.levels) this.show(view.levels)
    this.takeResult()
  }

  private showOwn(): void {
    this.view = null
    this.other = null
    if (this.live.levels !== this.own) this.show(this.own)
  }

  private show(levels: PictureLevels): void {
    this.host.shown.free(this.live.levels)
    this.live.levels = levels
    this.redraw()
  }

  private takeOther(grid: TileGrid): void {
    const { other } = this
    if (!other) {
      this.other = new PictureLevels(grid.clone())
      return
    }
    const changed = differing(other.grid, grid)
    other.grid.tiles = new Map(grid.tiles)
    const part = this.part === 'source' ? 'mask' : 'source'
    if (changed.length > 0) this.view?.touch(part, wholeTiles(changed))
  }

  private viewOf(mask: RecipeMask): LiveResult {
    const { other, own } = this
    if (this.view) return this.view
    if (!other) throw new Error('The other part of this layer is missing.')
    const parts =
      this.part === 'source' ? { source: own, mask: other } : { source: other, mask: own }
    const { shown } = this.host
    this.view = new LiveResult(
      parts,
      maskSettingsOf(mask),
      (levels, level, changed) => shown.touchLevel(levels, level, changed),
      (levels, changed) => shown.touch(levels, changed)
    )
    return this.view
  }

  /** Shows the finished picture, or has it worked out while what is on screen stays. */
  private takeResult(): void {
    const { recipe } = this.picture
    const known = recipe && this.host.results.knownHere(recipe)
    if (known) this.view?.take(known)
    else void this.ask()
    this.redraw()
  }

  /** Waits for the finished picture; one that was painted over meanwhile is not worked out. */
  private async ask(): Promise<void> {
    if (this.asking) return
    this.asking = true
    try {
      let recipe = this.picture.recipe
      while (recipe && this.view && !this.isClosed) {
        // oxlint-disable-next-line no-await-in-loop -- the layer may show another one by then
        const grid = await this.host.results.pixels(recipe)
        if (this.picture.recipe === recipe) {
          if (!grid) throw new Error('A picture this layer is made from is gone.')
          break
        }
        recipe = this.picture.recipe
      }
      if (recipe && this.view && !this.isClosed) this.takeResultOf(recipe)
    } catch (error) {
      console.warn('[Painting] A finished picture could not be worked out:', error)
    } finally {
      this.asking = false
    }
  }

  private takeResultOf(recipe: LayerRecipe): void {
    const known = this.host.results.knownHere(recipe)
    if (!known) return
    this.view?.take(known)
    this.redraw()
  }

  /** The painted part's own pixels changed. */
  touch(changed: Changed): void {
    if (this.view) this.view.touch(this.part, changed)
    else this.host.shown.touch(this.own, changed)
  }

  touchLevel(level: number, changed: Changed): void {
    if (this.view) this.view.touchLevel(this.part, level, changed)
    else this.host.shown.touchLevel(this.own, level, changed)
  }

  /** Brings what is shown of `level` up to date; false when there was no time for all of it. */
  settle(level: number, visible: () => ReadonlySet<number>): boolean {
    return this.view?.show(level, visible) ?? true
  }

  /** Shows the mask as other settings would have it; null as the layer has it. */
  preview(mask: Pick<RecipeMask, 'on' | 'density' | 'feather'> | null): void {
    const settings = this.picture.recipe?.mask
    if (!settings || !this.view) return
    this.view.setSettings(maskSettingsOf({ ...settings, ...mask }))
  }

  /** What the layer shows, all of it, worked out now unless it is there. */
  shownPixels(own: TileGrid): TileGrid {
    const { recipe } = this.picture
    if (!recipe || !this.view) return own
    return this.view.finished ?? this.host.results.nowOf(recipe) ?? own
  }

  /** Whether what is shown holds everything the layer's name stands for. */
  get isSettled(): boolean {
    return !this.view || this.view.isExact
  }

  close(): void {
    this.isClosed = true
  }
}
