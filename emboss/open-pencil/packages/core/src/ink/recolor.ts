import { omit } from 'es-toolkit/object'

import { TILE_PIXELS, type Tile, type TileEdit, type TileGrid } from '@open-pencil/pixels'
import type { Fill, SceneNode } from '@open-pencil/scene-graph'
import {
  brightnessOf,
  evenStops,
  gradientColorAt,
  mappedStops,
  steppedShare
} from '@open-pencil/scene-graph/drawing'
import type { Color } from '@open-pencil/scene-graph/primitives'

/** New colours by brightness, from the darkest to the brightest, or flat steps of the old ones. */
export interface Tones {
  colors?: readonly Color[]
  steps?: number
}

/** The change `tones` make to one colour; how see-through it is stays. */
export function toneChange({ colors, steps }: Tones): (color: Color) => Color {
  if (!colors) {
    return ({ r, g, b, a }) => ({
      r: steppedShare(r, steps),
      g: steppedShare(g, steps),
      b: steppedShare(b, steps),
      a
    })
  }
  const stops = evenStops(colors)
  return (color) => {
    const to = gradientColorAt(stops, steppedShare(brightnessOf(color), steps))
    return { r: to.r, g: to.g, b: to.b, a: to.a * color.a }
  }
}

/** A fill or stroke paint in its new colours, or null when it is a picture, a pattern, or video. */
export function recoloredPaint<T extends Omit<Fill, 'weight'>>(paint: T, tones: Tones): T | null {
  const change = toneChange(tones)
  if (paint.type === 'SOLID') return { ...paint, color: change(paint.color) }
  if (!paint.gradientStops) return null
  return {
    ...paint,
    gradientStops: mappedStops(paint.gradientStops, change, tones.steps !== undefined)
  }
}

const byte = (share: number) => Math.round(Math.min(1, Math.max(0, share)) * 255)

/** Each byte value's place after `steps`, for pictures recoloured channel by channel. */
const channelTable = (steps: number | undefined) =>
  Uint8Array.from({ length: 256 }, (_, value) => byte(steppedShare(value / 255, steps)))

/** The colour for each brightness, four bytes apiece. */
function brightnessTable(tones: Tones): Uint8Array {
  const change = toneChange(tones)
  const table = new Uint8Array(1024)
  for (let value = 0; value < 256; value++) {
    const share = value / 255
    const { r, g, b, a } = change({ r: share, g: share, b: share, a: 1 })
    table.set([byte(r), byte(g), byte(b), byte(a)], value * 4)
  }
  return table
}

function recoloredTile(tile: Tile, tones: Tones, table: Uint8Array): Tile {
  const out = new Uint8ClampedArray(tile)
  for (let at = 0; at < TILE_PIXELS * 4; at += 4) {
    if (tile[at + 3] === 0) continue
    if (!tones.colors) {
      for (let channel = 0; channel < 3; channel++) out[at + channel] = table[tile[at + channel]]
      continue
    }
    const bright = Math.round(0.3 * tile[at] + 0.59 * tile[at + 1] + 0.11 * tile[at + 2]) * 4
    for (let channel = 0; channel < 3; channel++) out[at + channel] = table[bright + channel]
    out[at + 3] = Math.round((tile[at + 3] * table[bright + 3]) / 255)
  }
  return out
}

/** A picture in its new colours, as one edit. */
export function recoloredPicture(grid: TileGrid, tones: Tones): TileEdit {
  const table = tones.colors ? brightnessTable(tones) : channelTable(tones.steps)
  const before = new Map(grid.tiles)
  const after = new Map(
    [...grid.tiles].map(([key, tile]) => [key, recoloredTile(tile, tones, table)] as const)
  )
  return { before, after }
}

type Paints = Pick<SceneNode, 'fills' | 'strokes'>

/** The bindings of `node` without the colour bindings of its own paints. */
function unboundColors(node: SceneNode): Pick<SceneNode, 'boundVariables'> | null {
  const bound = Object.keys(node.boundVariables).filter((field) =>
    /^(?:fills|strokes)\//.test(field)
  )
  return bound.length > 0 ? { boundVariables: omit(node.boundVariables, bound) } : null
}

/**
 * The changes that recolour everything a layer paints but its pictures: its fills and strokes, its
 * parts with fills of their own, and its text's. They leave the styles and variables they follow.
 */
export function recoloredLayer(node: SceneNode, tones: Tones): Partial<SceneNode> {
  const recolored = <T extends Omit<Fill, 'weight'>>(paints: readonly T[]): T[] =>
    paints.map((paint) => recoloredPaint(paint, tones) ?? paint)
  const paints: Paints = { fills: recolored(node.fills), strokes: recolored(node.strokes) }
  const network = node.vectorNetwork
  return {
    ...paints,
    ...(node.fillStyleId && { fillStyleId: null }),
    ...(node.strokeStyleId && { strokeStyleId: null }),
    ...unboundColors(node),
    ...(network?.regions.some(({ fills }) => fills) && {
      vectorNetwork: {
        ...network,
        regions: network.regions.map(({ fillStyleId: _style, ...region }) =>
          region.fills ? { ...region, fills: recolored(region.fills) } : region
        )
      }
    }),
    ...(node.styleRuns.some(({ style }) => style.fills) && {
      styleRuns: node.styleRuns.map((run) => {
        if (!run.style.fills) return run
        const style = omit(run.style, ['fillStyleId'])
        return { ...run, style: { ...style, fills: recolored(run.style.fills) } }
      })
    })
  }
}
