import type * as v from 'valibot'

import {
  Mask,
  QUICK_SPACING,
  QuickSelection,
  colorToAlpha,
  fringeKind,
  greyFromMask,
  readTwoLines,
  refineKind,
  removeMatte,
  shownMask,
  workTiles,
  type PixelPoint,
  type RefineSettings,
  type TileEdit,
  type TileGrid,
  type TwoLines
} from '@open-pencil/pixels'

import type { FigmaAPI } from '#core/figma-api'
import { maskOfPicture, maskSettingsOf, newRecipeMask } from '#core/pixels/recipe/parts'
import { cutBetweenLines } from '#core/pixels/recipe/two-lines'
import { keepUncut, uncutPixels } from '#core/pixels/recipe/uncut'
import { MAX_DABS, MAX_DAB_PIXELS } from '#core/tools/pixels/limits'
import type { editPixelsInputSchema } from '#core/tools/pixels/schema'
import { ToolRefusedError } from '#core/tools/schema'

import {
  needed,
  paintColor,
  partsNow,
  pixelsOf,
  sameTarget,
  showParts,
  type Target
} from './target'
import { workshopOf } from './workshop'

type EditArgs = v.InferOutput<typeof editPixelsInputSchema>

/** How long a call works before the page gets time for other things. */
const SLICE_MS = 12

const nextTask = () =>
  new Promise<void>((resolve) => {
    setTimeout(resolve)
  })

/** How many times a quick selection's brush is put down along `points`, at the most. */
function dabsAlong(points: readonly PixelPoint[], size: number): number {
  const step = Math.max(0.5, size * QUICK_SPACING)
  return points.reduce((dabs, { x, y }, i) => {
    const from = points[Math.max(0, i - 1)]
    return dabs + Math.hypot(x - from.x, y - from.y) / step + 1
  }, 0)
}

/** What a brush that goes along `points` selects: similar colours round it, up to their edges. */
export async function brushed(
  grid: TileGrid,
  points: readonly PixelPoint[],
  { size, spread, tolerance }: { size: number; spread: number; tolerance: number }
): Promise<Mask> {
  const dabs = dabsAlong(points, size)
  if (dabs > MAX_DABS || dabs * (size + 2 * spread) ** 2 > MAX_DAB_PIXELS) {
    throw new ToolRefusedError(
      'That is too far to go in one call: use points closer together, or fewer of them.'
    )
  }
  const quick = new QuickSelection(grid, {
    size,
    spread: Math.round(spread),
    tolerance: Math.round(tolerance)
  })
  for (const { x, y } of points) quick.add(x, y)
  while (quick.waiting) {
    quick.flush(SLICE_MS)
    await nextTask()
  }
  return quick.mask
}

/** A selection with a better edge. */
export async function refined(
  mask: Mask,
  { smooth, shift, feather, contrast }: Omit<RefineSettings, 'version'>
): Promise<Mask> {
  if (smooth === 0 && shift === 0 && feather === 0 && contrast === 0) {
    throw new ToolRefusedError('"refine" needs smooth, shift, feather, or contrast.')
  }
  const out = mask.combine(new Mask(mask.width, mask.height), 'add')
  const settings: RefineSettings = { version: 1, smooth, shift, feather, contrast }
  const { width, height } = mask
  const keys = Mask.all(width, height).tiles.keys()
  await workTiles(
    null,
    refineKind,
    settings,
    { pictures: {}, masks: { mask } },
    keys,
    (key, made) => {
      if (made.mask) out.tiles.set(key, made.mask)
      else if (made.mask === null) out.tiles.delete(key)
    }
  )
  return out
}

/**
 * Exchanges the colours along the edge of the whole picture for those farther in. It never works on
 * a selected place alone. Where the layer's mask makes the edge, that edge counts too.
 */
export async function removeFringeOf(
  target: Target,
  grid: TileGrid,
  edge: number
): Promise<TileEdit[]> {
  const mask = target.picture.recipe?.mask
  const masks: Record<string, Mask> = mask
    ? {
        cover: shownMask({
          mask: maskOfPicture(await pixelsOf(target, 'mask')),
          settings: maskSettingsOf(mask)
        })
      }
    : {}
  const edit: TileEdit = { before: new Map(), after: new Map() }
  const settings = fringeKind.check({ width: Math.round(edge) })
  await workTiles(
    null,
    fringeKind,
    settings,
    { pictures: { picture: grid }, masks },
    grid.allKeys(),
    (key, { tile }) => {
      if (tile === undefined) return
      edit.before.set(key, grid.tiles.get(key))
      edit.after.set(key, tile ?? undefined)
    }
  )
  return [edit]
}

/** Makes a colour see-through, or takes it out of soft edges that were mixed with it. */
export async function removeBackgroundColor(
  { picture }: Target,
  grid: TileGrid,
  { color, from }: EditArgs,
  selection: Mask | null
): Promise<TileEdit[]> {
  const { rgb } = paintColor(color, 'remove_background_color')
  const isEdges = from === 'soft_edges'
  if (isEdges && picture.recipe?.mask) {
    throw new ToolRefusedError(
      'The soft edge of this layer comes from its mask. Use "remove_fringe", or work the mask in ' +
        'with layer_mask "apply" first.'
    )
  }
  const edits: TileEdit[] = []
  let start = performance.now()
  for (const key of grid.tiles.keys()) {
    edits.push(
      isEdges ? removeMatte(grid, rgb, null, [key]) : colorToAlpha(grid, rgb, selection, [key])
    )
    if (performance.now() - start < SLICE_MS) continue
    await nextTask()
    start = performance.now()
  }
  return edits
}

/** The lines Claude gives, and which colours lie on either side when it says so. */
export interface GivenLines {
  inner?: number[][][]
  outer?: number[][][]
  inner_color?: string
  outer_color?: string
}

function twoLines(given: GivenLines): TwoLines {
  const points = (lines: number[][][]) => lines.map((line) => line.map(([x, y]) => ({ x, y })))
  const color = (text?: string) => (text === undefined ? null : paintColor(text, 'cut_out').rgb)
  return readTwoLines({
    inner: points(needed(given.inner, 'inner', 'cut_out')),
    outer: points(needed(given.outer, 'outer', 'cut_out')),
    innerColor: color(given.inner_color),
    outerColor: color(given.outer_color)
  })
}

/**
 * Cuts the layer out between lines inside and outside of an object. It works on the layer's own
 * pixels, and its mask is always a new one, never joined with the one there was.
 */
export async function cutOut(figma: FigmaAPI, target: Target, given: GivenLines): Promise<Mask> {
  const lines = twoLines(given)
  const { graph } = target
  const { store, results } = workshopOf(graph)
  const parts = partsNow(target.picture)
  const uncut = await uncutPixels(parts, results)
  sameTarget(figma, target)
  const { colors, mask } = await cutBetweenLines(null, uncut.grid, lines)
  if (mask.empty) {
    throw new ToolRefusedError(
      'Nothing lies inside these lines. "inner" goes round what stays, "outer" round the inner one.'
    )
  }
  const pixels = store.add(colors, store.get(parts.source))
  const image = store.add(greyFromMask(mask))
  const { name: from, made } = keepUncut(store, uncut)
  const next = {
    ...parts,
    source: pixels.name,
    mask: newRecipeMask(image.name),
    cut: { from, made: pixels.name }
  }
  await showParts(figma, target, next, [pixels, image, ...made])
  return mask
}
