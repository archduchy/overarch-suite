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

import { describeSelection, select, selectionOf } from './selection'
import { editableTarget, needed, paintColor, pixelsOf } from './target'

type Args = v.InferOutput<typeof selectPixelsInputSchema>
type Shape = 'rectangle' | 'ellipse' | 'polygon' | 'wand' | 'color_range'

function box(args: Args) {
  const x0 = needed(args.x, 'x', args.action)
  const y0 = needed(args.y, 'y', args.action)
  const width = needed(args.width, 'width', args.action)
  const height = needed(args.height, 'height', args.action)
  return { x0, y0, x1: x0 + width, y1: y0 + height }
}

const SHAPES: Record<Shape, (args: Args, grid: TileGrid) => Mask> = {
  rectangle: (args, { width, height }) => rectangleMask(width, height, box(args)),
  ellipse: (args, { width, height }) => ellipseMask(width, height, box(args)),
  polygon: (args, { width, height }) => {
    const points = needed(args.points, 'points', 'polygon').map(([x, y]) => {
      if (Math.max(Math.abs(x), Math.abs(y)) > MAX_COORDINATE) {
        throw new ToolRefusedError(`Corners lie within ±${MAX_COORDINATE}.`)
      }
      return { x, y }
    })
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
  }
}

function changed(args: Args, grid: TileGrid, current: Mask | null): Mask {
  const { width, height } = grid
  if (args.action === 'invert') return (current ?? Mask.all(width, height)).invert()
  if (!current) {
    throw new ToolRefusedError(`Nothing is selected to ${args.action}. Select an area first.`)
  }
  const amount = needed(args.amount, 'amount', args.action)
  if (args.action === 'feather') return featherMask(current, amount)
  return growMask(current, args.action === 'shrink' ? -amount : amount)
}

function combined(args: Args, grid: TileGrid, current: Mask | null): Mask | null {
  const { action, combine } = args
  if (action === 'all') return Mask.all(grid.width, grid.height)
  if (action === 'none') return null
  if (action === 'get') return current
  if (action === 'grow' || action === 'shrink' || action === 'feather' || action === 'invert') {
    return changed(args, grid, current)
  }
  const shape = SHAPES[action](args, grid)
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
  const mask = combined(args, grid, current)
  if (args.action !== 'get') select(target.graph, args.id, mask)
  return {
    id: args.id,
    picture: { width: grid.width, height: grid.height },
    ...describeSelection(mask, grid)
  }
}
