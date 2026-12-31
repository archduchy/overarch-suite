import { TileGrid } from '@open-pencil/pixels'
import { seededRandom, tiledNoise, valueAt } from '@open-pencil/scene-graph/drawing'
import type { Color } from '@open-pencil/scene-graph/primitives'

export const TEXTURES = ['SILK', 'BRUSHED_METAL', 'PAPER'] as const
export type TextureName = (typeof TEXTURES)[number]

export interface TextureStyle {
  /** The width of a fold, the length of a scratch, or the size of the grain, in pixels. */
  size: number
  color: Color
  /** How strongly it shows, 0 to 1. */
  strength: number
  seed: number
}

/** A picture that repeats without a seam, and how large its pixels are drawn. */
export interface Texture {
  grid: TileGrid
  scale: number
}

/** The longest side of a texture's picture. */
const LONGEST = 1024

/** How light a place is: -1 black, 0 the colour itself, 1 white. */
type Light = (x: number, y: number) => number

function painted(width: number, height: number, color: Color, light: Light): TileGrid {
  const pixels = new Uint8ClampedArray(width * height * 4)
  const base = [color.r, color.g, color.b]
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const shade = Math.min(1, Math.max(-1, light(x, y)))
      const at = (y * width + x) * 4
      for (const [channel, value] of base.entries())
        pixels[at + channel] = 255 * (shade > 0 ? value + (1 - value) * shade : value * (1 + shade))
      pixels[at + 3] = 255
    }
  }
  return TileGrid.fromRgba(pixels, width, height)
}

/** Soft folds that run into each other, bright along their crests. */
function silk({ size, color, strength, seed }: TextureStyle): Texture {
  const scale = Math.max(1, (size * 5) / LONGEST)
  const side = Math.max(16, Math.round((size * 5) / scale))
  const across = (x: number, count: number) => (x / side) * count
  const height = (x: number, y: number) => {
    const slow = tiledNoise(seed, across(x, 3), across(y, 2), { columns: 3, rows: 2 })
    const quick = tiledNoise(seed + 1, across(x, 6), across(y, 4), { columns: 6, rows: 4 })
    // Whole turns across the picture in both directions, so the folds meet at its edges.
    const turns = across(x, 5) + across(y, 2) + slow * 0.9 + quick * 0.28
    return Math.sin(turns * 2 * Math.PI) + 0.18 * Math.sin((turns * 2 + slow) * 2 * Math.PI)
  }
  const step = side / 200
  const grid = painted(side, side, color, (x, y) => {
    const level = height(x, y)
    const slope = (height(x + step, y) - level) * 7 + (height(x, y + step) - level) * 3
    const sheen = Math.max(0, 1 - Math.abs(slope - 0.6) * 1.15) ** 2
    return strength * (Math.tanh(slope * 0.75) * 0.42 - 0.12 + level * 0.1 + sheen * 0.42)
  })
  return { grid, scale }
}

/** Fine scratches side by side, some longer and brighter than others. */
function brushedMetal({ size, color, strength, seed }: TextureStyle): Texture {
  const width = Math.min(LONGEST, Math.max(64, Math.round(size * 4)))
  const height = 512
  const lengths = [1, 0.35, 0.1].map((share) => Math.max(2, Math.round(width / (size * share))))
  const grid = painted(width, height, color, (x, y) => {
    let light = 0
    for (const [index, columns] of lengths.entries()) {
      const at = (x / width) * columns + valueAt(seed + index, y) * columns
      light += tiledNoise(seed + index, at, y, { columns, rows: height }) * [0.5, 0.32, 0.18][index]
    }
    const row = tiledNoise(seed + 7, 0, y / 8, { columns: 1, rows: height / 8 })
    const bright = Math.max(0, light - 0.45) * 1.6
    return strength * (light * 0.42 + row * 0.1 + bright)
  })
  return { grid, scale: 0.5 }
}

/** Marks a few hundred fibres in a field of light, each a short bent hair. */
function fibres(side: number, size: number, seed: number): Float32Array {
  const field = new Float32Array(side * side)
  const random = seededRandom(seed)
  const count = Math.round((side * side) / 900)
  for (let index = 0; index < count; index++) {
    let [x, y, turn] = [random() * side, random() * side, random() * Math.PI * 2]
    const bend = (random() - 0.5) * 0.12
    const light = random() < 0.35 ? -0.5 : 0.45
    const length = size * (3 + random() * 9)
    for (let step = 0; step < length; step++) {
      const at = (Math.floor(y + side) % side) * side + (Math.floor(x + side) % side)
      field[at] = light * Math.sin((Math.PI * step) / length)
      x += Math.cos(turn)
      y += Math.sin(turn)
      turn += bend
    }
  }
  return field
}

/** Paper: an uneven surface lit from the top left, with fibres in it. */
function paper({ size, color, strength, seed }: TextureStyle): Texture {
  const side = 512
  const grains = [1, 2.5, 9].map((share) => Math.max(2, Math.round(side / (size * 2 * share))))
  const height = (x: number, y: number) => {
    let level = 0
    for (const [index, count] of grains.entries()) {
      const noise = tiledNoise(seed + index, (x / side) * count, (y / side) * count, {
        columns: count,
        rows: count
      })
      level += noise * [1, 1.3, 1.6][index]
    }
    return level
  }
  const field = fibres(side, size * 2, seed + 20)
  const grid = painted(side, side, color, (x, y) => {
    const slope = height(x + size, y + size) - height(x, y)
    const speck = valueAt(seed + 30, x, y) - 0.5
    return strength * (slope * 0.055 + speck * 0.05 + field[y * side + x] * 0.13)
  })
  return { grid, scale: 0.5 }
}

const MAKERS = { SILK: silk, BRUSHED_METAL: brushedMetal, PAPER: paper }

export const texture = (name: TextureName, style: TextureStyle): Texture => MAKERS[name](style)
