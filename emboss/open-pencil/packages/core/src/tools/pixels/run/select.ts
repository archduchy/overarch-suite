import type * as v from 'valibot'

import {
  Mask,
  colorRangeMask,
  ellipseMask,
  featherMask,
  growMask,
  polygonMask,
  rectangleMask,
  wandMask,
  type TileGrid
} from '@open-pencil/pixels'

import type { FigmaAPI } from '#core/figma-api'
import { MAX_COORDINATE } from '#core/tools/pixels/limits'
import type { selectPixelsInputSchema } from '#core/tools/pixels/schema'
import { ToolRefusedError } from '#core/tools/schema'

import { brushed, refined } from './cutout'
import { describeSelection, select, selectionOf } from './selection'
import { editableTarget, needed, paintColor, pixelsOf, sameTarget } from './target'

type Args = v.InferOutput<typeof selectPixelsInputSchema>
type Shape = 'rectangle' | 'ellipse' | 'polygon' | 'wand' | 'color_range' | 'quick'

function box(args: Args) {
  const x0 = needed(args.x, 'x', args.action)
  const y0 = needed(args.y, 'y', args.action)
  const width = needed(args.width, 'width', args.action)
  const height = needed(args.height, 'height', args.action)
  return { x0, y0, x1: x0 + width, y1: y0 + height }
}

const pointsOf = (args: Args) =>
  needed(args.points, 'points', args.action).map(([x, y]) => {
    if (Math.max(Math.abs(x), Math.abs(y)) > MAX_COORDINATE) {
      throw new ToolRefusedError(`Points lie within ±${MAX_COORDINATE}.`)
    }
    return { x, y }
  })

const SHAPES: Record<Shape, (args: Args, grid: TileGrid) => Mask | Promise<Mask>> = {
  rectangle: (args, { width, height }) => rectangleMask(width, height, box(args)),
  ellipse: (args, { width, height }) => ellipseMask(width, height, box(args)),
  polygon: (args, { width, height }) => {
    const points = pointsOf(args)
    if (points.length < 3) throw new ToolRefusedError('"polygon" needs at least 3 points.')
    return polygonMask(width, height, points)
  },
  wand: (args, grid) => {
    const { x, y } = needed(args.at, 'at', 'wand')
    return wandMask(grid, x, y, { tolerance: args.tolerance, contiguous: args.contiguous })
  },
  color_range: (args, grid) => {
    const colors = needed(args.colors, 'colors', 'color_range')
    const rgb = colors.map((color) => paintColor(color, 'color_range').rgb)
    return colorRangeMask(grid, rgb, args.fuzziness)
  },
  quick: (args, grid) => brushed(grid, pointsOf(args), args)
}

const CHANGES = ['grow', 'shrink', 'feather', 'refine', 'invert'] as const

const isChange = (action: Args['action']): action is (typeof CHANGES)[number] =>
  CHANGES.some((change) => change === action)

function changed(args: Args, grid: TileGrid, current: Mask | null): Mask | Promise<Mask> {
  const { width, height } = grid
  if (args.action === 'invert') return (current ?? Mask.all(width, height)).invert()
  if (!current) {
    throw new ToolRefusedError(`Nothing is selected to ${args.action}. Select an area first.`)
  }
  if (args.action === 'refine') return refined(current, args)
  const amount = needed(args.amount, 'amount', args.action)
  if (args.action === 'feather') return featherMask(current, amount)
  return growMask(current, args.action === 'shrink' ? -amount : amount)
}

async function combined(args: Args, grid: TileGrid, current: Mask | null): Promise<Mask | null> {
  const { action, combine } = args
  if (action === 'all') return Mask.all(grid.width, grid.height)
  if (action === 'none') return null
  if (action === 'get') return current
  if (isChange(action)) return changed(args, grid, current)
  const shape = await SHAPES[action](args, grid)
  if (combine === 'replace') return shape
  if (current) return current.combine(shape, combine)
  // Without a selection every pixel counts as selected.
  if (combine === 'subtract') return Mask.all(grid.width, grid.height).combine(shape, combine)
  return shape
}

export async function runSelectPixels(figma: FigmaAPI, args: Args) {
  const target = editableTarget(figma, args.id)
  const grid = await pixelsOf(target)
  const current = selectionOf(target.graph, args.id, target.picture.hash, grid)
  const mask = await combined(args, grid, current)
  if (args.action !== 'get') {
    // The person can have started to paint, or changed the picture, while it was looked at.
    sameTarget(figma, target)
    select(target.graph, args.id, mask)
  }
  return {
    id: args.id,
    picture: { width: grid.width, height: grid.height },
    ...describeSelection(mask, grid)
  }
}
