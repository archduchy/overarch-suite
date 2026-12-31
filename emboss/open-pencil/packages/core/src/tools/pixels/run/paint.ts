import type * as v from 'valibot'

import {
  bucketFill,
  gradientFill,
  type Mask,
  type TileEdit,
  type TileGrid
} from '@open-pencil/pixels'

import type { FigmaAPI } from '#core/figma-api'
import type { paintInputSchema } from '#core/tools/pixels/schema'
import { ToolRefusedError } from '#core/tools/schema'

import { selectionOf } from './selection'
import { smudgeChange, strokeChange, tipOf } from './strokes'
import { changePicture, editableTarget, needed, paintColor, pixelsOf } from './target'

type Args = v.InferOutput<typeof paintInputSchema>

function bucketChange(args: Args, selection: Mask | null) {
  const at = needed(args.at, 'at', 'bucket')
  const color = args.erase ? null : paintColor(args.color, 'bucket')
  return (grid: TileGrid): TileEdit[] => {
    if (at.x < 0 || at.y < 0 || at.x >= grid.width || at.y >= grid.height) {
      throw new ToolRefusedError(
        `"at" is outside the picture, which is ${grid.width} × ${grid.height} pixels.`
      )
    }
    const paint = {
      color: color?.rgb ?? ([0, 0, 0] as const),
      opacity: args.opacity * (color?.alpha ?? 1),
      blend: args.blend,
      erase: args.erase,
      lockAlpha: args.lock_alpha
    }
    const options = { tolerance: args.tolerance, contiguous: args.contiguous, selection }
    return [bucketFill(grid, at.x, at.y, paint, options)]
  }
}

function gradientChange(args: Args, selection: Mask | null) {
  const from = needed(args.from, 'from', 'gradient')
  const to = needed(args.to, 'to', 'gradient')
  if (from.x === to.x && from.y === to.y) {
    throw new ToolRefusedError('"from" and "to" are the same point, so there is no gradient.')
  }
  if (args.erase) throw new ToolRefusedError('A gradient cannot erase; give stops with opacity.')
  const stops = needed(args.stops, 'stops', 'gradient').map((stop) => {
    const color = paintColor(stop.color, 'gradient')
    return { at: stop.at, color: color.rgb, alpha: stop.opacity * color.alpha }
  })
  const gradient = {
    shape: args.shape,
    from,
    to,
    stops,
    opacity: args.opacity,
    blend: args.blend,
    lockAlpha: args.lock_alpha
  }
  return (grid: TileGrid): TileEdit[] => [gradientFill(grid, gradient, selection)]
}

async function changeOf(figma: FigmaAPI, args: Args, selection: Mask | null) {
  if (args.action === 'bucket') return bucketChange(args, selection)
  if (args.action === 'gradient') return gradientChange(args, selection)
  if (args.action === 'smudge') return smudgeChange(args, selection)
  return strokeChange(args, selection, args.tip ? await tipOf(figma, args.tip.layer_id) : null)
}

export async function runPaint(figma: FigmaAPI, args: Args) {
  const target = editableTarget(figma, args.id)
  const size = await pixelsOf(target)
  const selection = args.use_selection
    ? selectionOf(target.graph, args.id, target.picture.hash, size)
    : null
  const change = await changeOf(figma, args, selection)
  const { changed } = await changePicture(figma, args.id, change)
  return { id: args.id, changed, within_selection: selection !== null }
}
