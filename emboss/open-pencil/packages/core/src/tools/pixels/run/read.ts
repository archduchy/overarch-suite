import { bytesToHex } from '@noble/hashes/utils.js'
import type * as v from 'valibot'

import type { TileGrid } from '@open-pencil/pixels'

import type { FigmaAPI } from '#core/figma-api'
import { MAX_AVERAGED_PIXELS, MAX_LISTED_PIXELS } from '#core/tools/pixels/limits'
import type { readPixelsInputSchema } from '#core/tools/pixels/schema'
import { ToolRefusedError } from '#core/tools/schema'

import { pictureTarget, pixelsOf } from './target'

type Args = v.InferOutput<typeof readPixelsInputSchema>

interface Area {
  x: number
  y: number
  width: number
  height: number
}

/** The part of the asked area that lies on the picture. */
function areaOf(args: Args, grid: TileGrid): Area {
  const x = Math.max(0, Math.floor(args.x))
  const y = Math.max(0, Math.floor(args.y))
  const right = Math.min(grid.width, Math.floor(args.x) + Math.floor(args.width ?? grid.width))
  const bottom = Math.min(grid.height, Math.floor(args.y) + Math.floor(args.height ?? grid.height))
  if (right <= x || bottom <= y) {
    throw new ToolRefusedError(
      `The area is outside the picture, which is ${grid.width} × ${grid.height} pixels.`
    )
  }
  const area = { x, y, width: right - x, height: bottom - y }
  if (area.width * area.height > MAX_AVERAGED_PIXELS) {
    throw new ToolRefusedError(
      `Read at most ${MAX_AVERAGED_PIXELS} pixels at once; give a smaller width and height.`
    )
  }
  return area
}

const hex = (channels: readonly number[]) =>
  `#${bytesToHex(Uint8Array.from(channels))}`.toUpperCase()

const colorText = (r: number, g: number, b: number, a: number) =>
  hex(a === 255 ? [r, g, b] : [r, g, b, a])

export async function runReadPixels(figma: FigmaAPI, args: Args) {
  const grid = await pixelsOf(pictureTarget(figma, args.id), args.part)
  const area = areaOf(args, grid)
  const count = area.width * area.height
  const rows: string[] | null = count <= MAX_LISTED_PIXELS ? [] : null
  const sum = [0, 0, 0]
  let alphaSum = 0
  let clear = 0
  let partly = 0
  for (let y = area.y; y < area.y + area.height; y++) {
    const row: string[] = []
    for (let x = area.x; x < area.x + area.width; x++) {
      const [r, g, b, a] = grid.colorAt(x, y)
      if (a === 0) clear++
      else if (a < 255) partly++
      sum[0] += r * a
      sum[1] += g * a
      sum[2] += b * a
      alphaSum += a
      if (rows) row.push(colorText(r, g, b, a))
    }
    rows?.push(row.join(' '))
  }
  // Each colour counts as much as it shows, so see-through pixels do not darken the average.
  const average = sum.map((value) => (alphaSum ? Math.round(value / alphaSum) : 0))
  const share = (part: number) => Math.round((part / count) * 1000) / 1000
  return {
    id: args.id,
    picture: { width: grid.width, height: grid.height },
    area,
    average_color: alphaSum ? hex(average) : null,
    average_alpha: Math.round(alphaSum / count),
    see_through: share(clear),
    partly_see_through: share(partly),
    ...(rows ? { rows } : { note: `Over ${MAX_LISTED_PIXELS} pixels, so only averages.` })
  }
}
