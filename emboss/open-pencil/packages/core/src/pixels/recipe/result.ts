import { isEqual } from 'es-toolkit'

import {
  TileGrid,
  layerMaskKind,
  tilesToRedo,
  workTiles,
  type MaskSettings,
  type TileResult,
  type WorkOptions,
  type WorkerPool
} from '@open-pencil/pixels'

import { differing, maskOfPicture } from './parts'

/** What a layer's finished picture is worked out from. All pixels are finished ones. */
export interface ResultInputs {
  source: TileGrid
  /** The mask's grey picture; null for a layer without one. */
  mask: TileGrid | null
  settings: MaskSettings | null
}

/** A finished picture and what it was made from, by which the next one takes less work. */
export interface KnownResult extends ResultInputs {
  grid: TileGrid
}

/** Whether anything is hidden at all; without it the picture is the source. */
export const hidesSome = ({ mask, settings }: ResultInputs): boolean =>
  mask !== null && settings !== null && settings.enabled && settings.density > 0

const isSameSize = (a: TileGrid, b: TileGrid): boolean =>
  a.width === b.width && a.height === b.height

/** The tiles of the finished picture to work out, when `known` is one from before. */
function tilesToMake(
  { source, mask, settings }: ResultInputs,
  known: KnownResult | null
): { grid: TileGrid; keys: number[] } {
  const fresh = { grid: new TileGrid(source.width, source.height), keys: [...source.tiles.keys()] }
  if (!known?.mask || !mask || !settings) return fresh
  if (!isSameSize(known.source, source) || !isEqual(known.settings, settings)) return fresh
  const changed = tilesToRedo(
    layerMaskKind,
    settings,
    'mask',
    differing(known.mask, mask),
    source.tiles.keys(),
    source
  )
  const keys = new Set([...differing(known.source, source), ...changed])
  const grid = known.grid.clone()
  for (const key of keys) if (!source.tiles.has(key)) grid.tiles.delete(key)
  return { grid, keys: [...keys].filter((key) => source.tiles.has(key)) }
}

/** Puts a tile's answer into the finished picture; one left as it was is the source's own. */
function taker(grid: TileGrid, source: TileGrid) {
  return (key: number, { tile = source.tiles.get(key) }: TileResult) => {
    if (tile) grid.tiles.set(key, tile)
    else grid.tiles.delete(key)
  }
}

function checkSizes({ source, mask }: ResultInputs): void {
  if (mask && !isSameSize(source, mask)) {
    throw new RangeError('The mask has another size than the picture.')
  }
}

/** Works a layer's finished picture out, in the workers of `pool` or on the page in slices. */
export async function makeResult(
  pool: WorkerPool | null,
  inputs: ResultInputs,
  known: KnownResult | null = null,
  options: WorkOptions = {}
): Promise<TileGrid> {
  checkSizes(inputs)
  const { source, mask, settings } = inputs
  options.signal?.throwIfAborted()
  if (!mask || !settings || !hidesSome(inputs)) return source.clone()
  const { grid, keys } = tilesToMake(inputs, known)
  const given = { pictures: { picture: source }, masks: { mask: maskOfPicture(mask) } }
  await workTiles(pool, layerMaskKind, settings, given, keys, taker(grid, source), options)
  return grid
}

/** The same at once, on the page; null when that takes the work of more than `most` tiles. */
export function resultNow(
  inputs: ResultInputs,
  known: KnownResult | null = null,
  most = Number.POSITIVE_INFINITY
): TileGrid | null {
  checkSizes(inputs)
  const { source, mask, settings } = inputs
  if (!mask || !settings || !hidesSome(inputs)) return source.clone()
  // A soft edge takes many times as long as a hard one.
  if (settings.feather > 0 && Number.isFinite(most)) return null
  const { grid, keys } = tilesToMake(inputs, known)
  if (keys.length > most) return null
  const take = taker(grid, source)
  const tileOf = layerMaskKind.open(settings, {
    pictures: { picture: source },
    masks: { mask: maskOfPicture(mask) }
  })
  for (const key of keys) take(key, tileOf(key))
  return grid
}
