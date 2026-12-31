import { isRecord } from '@open-pencil/std/records'

import type { RGBColor } from '../blend/paint'
import { BLEED_RULES, averageColor, bleedEdges, type BleedSettings } from '../color/bleed'
import type { TileEdit } from '../edit'
import { alphaFromMask } from '../mask/alpha'
import { Mask, type MaskTile } from '../mask/mask'
import { readSettings, scaleSettings } from '../settings'
import { TileGrid } from '../tiles'
import { NO_EDGES, type TileResult, type WorkInputs, type WorkKind } from '../work/kind'
import { keysRound, requireSameSize, tidyMaskTile } from '../work/near'
import { FRINGE_RULES, fringeReach, removeFringe, type FringeSettings } from './fringe'
import { MASK_RULES, maskReach, maskTileOf, type MaskSettings } from './layer-mask'
import { sameMaskTile } from './mask-edit'
import { REFINE_RULES, refineReach, refineTile, type RefineSettings } from './refine'
import {
  TwoLineCutout,
  readTwoLines,
  tilesAlong,
  type ClosedLine,
  type TwoLines
} from './two-lines'

const unknown = (type: string, input: string) =>
  new RangeError(`Work of the kind ${type} has no input called ${input}`)

function pictureOf({ pictures }: WorkInputs, type: string): TileGrid {
  if (!('picture' in pictures)) throw new RangeError(`Work of the kind ${type} needs a picture`)
  return pictures.picture
}

function maskOf({ masks }: WorkInputs, type: string): Mask {
  if (!('mask' in masks)) throw new RangeError(`Work of the kind ${type} needs a mask`)
  return masks.mask
}

const optional = ({ masks }: WorkInputs, name: string): Mask | null =>
  name in masks ? masks[name] : null

/** The one tile of an edit as an answer. */
function pictureResult({ after }: TileEdit, key: number): TileResult {
  return after.has(key) ? { tile: after.get(key) ?? null } : {}
}

function maskResult(mask: Mask, key: number, made: MaskTile | null): TileResult {
  const tile = tidyMaskTile(made, key, mask)
  return sameMaskTile(mask.tiles.get(key), tile ?? undefined) ? {} : { mask: tile }
}

/**
 * A layer's mask with its settings. With a picture: the picture as the mask lets it through.
 * Without one: the mask as it is shown, for example as the `cover` of `fringe`.
 */
export const layerMaskKind: WorkKind<MaskSettings> = {
  type: 'layer-mask',
  check: (stored) => readSettings(MASK_RULES, stored),
  scaled: (settings, factor) => scaleSettings(MASK_RULES, settings, ['feather'], factor),
  needs(settings, input, key, size) {
    if (input === 'picture') return [key]
    if (input === 'mask') return keysRound(key, maskReach(settings), size)
    throw unknown('layer-mask', input)
  },
  grows: () => NO_EDGES,
  open(settings, inputs) {
    const mask = maskOf(inputs, 'layer-mask')
    if (!('picture' in inputs.pictures)) {
      return (key) => maskResult(mask, key, maskTileOf({ mask, settings }, key))
    }
    const { picture } = inputs.pictures
    requireSameSize(picture, mask)
    return (key) => {
      const tile = picture.tiles.get(key)
      if (!tile) return {}
      const { width, height } = picture
      const part = new TileGrid(width, height)
      part.tiles.set(key, tile)
      const shown = new Mask(width, height)
      const picked = tidyMaskTile(maskTileOf({ mask, settings }, key), key, mask)
      if (picked) shown.tiles.set(key, picked)
      return pictureResult(alphaFromMask(part, shown), key)
    }
  }
}

/** A selection or a mask with a better edge. */
export const refineKind: WorkKind<RefineSettings> = {
  type: 'refine',
  check: (stored) => readSettings(REFINE_RULES, stored),
  scaled: (settings, factor) =>
    scaleSettings(REFINE_RULES, settings, ['smooth', 'shift', 'feather'], factor),
  needs(settings, input, key, size) {
    if (input === 'mask') return keysRound(key, refineReach(settings), size)
    throw unknown('refine', input)
  },
  grows: () => NO_EDGES,
  open(settings, inputs) {
    const mask = maskOf(inputs, 'refine')
    return (key) => maskResult(mask, key, refineTile(mask, settings, key))
  }
}

/** A picture without the coloured line along its edge. */
export const fringeKind: WorkKind<FringeSettings> = {
  type: 'fringe',
  check: (stored) => readSettings(FRINGE_RULES, stored),
  scaled: (settings, factor) => scaleSettings(FRINGE_RULES, settings, ['width', 'reach'], factor),
  needs(settings, input, key, size) {
    if (input === 'selection') return [key]
    if (input === 'picture' || input === 'cover') return keysRound(key, fringeReach(settings), size)
    throw unknown('fringe', input)
  },
  grows: () => NO_EDGES,
  open(settings, inputs) {
    const picture = pictureOf(inputs, 'fringe')
    const selection = optional(inputs, 'selection')
    const cover = optional(inputs, 'cover')
    return (key) => pictureResult(removeFringe(picture, settings, selection, cover, [key]), key)
  }
}

const scaledLines = (lines: readonly ClosedLine[], factor: number): ClosedLine[] =>
  lines.map((line) => line.map(({ x, y }) => ({ x: x * factor, y: y * factor })))

/** A picture cut out between two lines: its mask, and its colours without the background. */
export const twoLinesKind: WorkKind<TwoLines> = {
  type: 'two-lines',
  check: (stored) => readTwoLines(stored),
  scaled: (settings, factor) => ({
    ...settings,
    inner: scaledLines(settings.inner, factor),
    outer: scaledLines(settings.outer, factor)
  }),
  needs(_settings, input, key) {
    if (input === 'picture') return [key]
    throw unknown('two-lines', input)
  },
  needsToOpen(settings, input, size) {
    if (input === 'picture') return tilesAlong([...settings.inner, ...settings.outer], size)
    throw unknown('two-lines', input)
  },
  grows: () => NO_EDGES,
  open(settings, inputs) {
    const picture = pictureOf(inputs, 'two-lines')
    const cutout = new TwoLineCutout(picture, settings)
    return (key) => {
      const { mask, colors } = cutout.tile(key)
      return { ...pictureResult(colors, key), mask: tidyMaskTile(mask, key, picture) }
    }
  }
}

/**
 * The settings of `bleedEdges`, and the picture's average colour if it is known already. Without
 * it, all of the picture has to be looked at first; `averageInSlices` finds it.
 */
export type BleedWork = BleedSettings & { average: RGBColor | null }

const BLACK: RGBColor = [0, 0, 0]

/** A picture with colour under its see-through edges. */
export const bleedKind: WorkKind<BleedWork> = {
  type: 'bleed',
  check(stored) {
    const settings = readSettings(BLEED_RULES, stored)
    const given = isRecord(stored) ? (stored.average ?? null) : null
    if (given === null) return { ...settings, average: null }
    const { average } = readSettings({ average: { start: BLACK } }, { average: given })
    return { ...settings, average }
  },
  scaled: (settings, factor) => scaleSettings(BLEED_RULES, settings, ['distance'], factor),
  needs({ distance, rest, wrap, average }, input, key, size) {
    if (input === 'selection') return [key]
    if (input !== 'picture') throw unknown('bleed', input)
    return rest === 'average' && !average ? 'all' : keysRound(key, distance, size, wrap)
  },
  grows: () => NO_EDGES,
  open({ average: given, ...settings }, inputs) {
    const picture = pictureOf(inputs, 'bleed')
    const selection = optional(inputs, 'selection')
    const average = given ?? (settings.rest === 'average' ? averageColor(picture) : BLACK)
    return (key) => pictureResult(bleedEdges(picture, settings, selection, [key], average), key)
  }
}

export const CUTOUT_KINDS: readonly WorkKind<unknown>[] = [
  layerMaskKind,
  refineKind,
  fringeKind,
  twoLinesKind,
  bleedKind
]
