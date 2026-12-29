import { randomFrom, throughJPEG, type Pixels, type RGB } from './draw'

/**
 * A product whose light, rounded part is in nearly the background's own colour: the part stands on
 * a coloured block, on a white ground. Its soft shading is as smooth as a shadow's.
 */
export interface LightPart {
  shape: 'ball' | 'egg' | 'cap'
  width: number
  height: number
  /** Half the part's height, as a share of the picture's. */
  size: number
  /** Width of its outline in pixels, as a lens draws it. */
  edge: number
  /** Its light where it is brightest and darkest, beside the background's. */
  light: readonly [darkest: number, brightest: number]
  grain?: number
  jpeg?: number
}

const GROUND = 248
const BLOCK: RGB = [30, 70, 170]

export function lightPart(part: LightPart): { picture: Pixels; inside: Uint8Array } {
  const { shape, width, height, size, edge, grain = 0, jpeg } = part
  const [darkest, brightest] = part.light
  const random = randomFrom(11)
  const cover = (distance: number) => {
    const share = Math.max(0, Math.min(1, 0.5 - distance / edge))
    return share * share * (3 - 2 * share)
  }
  const data = new Uint8ClampedArray(width * height * 4)
  const inside = new Uint8Array(width * height)
  const down = height * size
  const across = shape === 'egg' ? down * 0.75 : down
  const [centerX, centerY] = [width / 2, height * 0.36]
  for (let y = 0, index = 0; y < height; y++) {
    for (let x = 0; x < width; x++, index++) {
      const u = (x - centerX) / across
      const v = (y - centerY) / down
      const length = Math.hypot(u, v)
      let outside = -down
      if (shape === 'cap')
        outside = Math.max(Math.abs(x - centerX) - across, Math.abs(y - centerY) - down)
      else if (length > 0) outside = ((length - 1) * Math.hypot(x - centerX, y - centerY)) / length
      // Lit from the upper left; a cap is a cylinder, which is as light all the way down.
      const lean = shape === 'cap' ? 0 : v
      const facing = Math.sqrt(Math.max(0, 1 - u * u - lean * lean))
      const lit = Math.max(0, 0.82 * facing - 0.35 * u - 0.45 * lean)
      const part = cover(outside)
      const block = cover(
        Math.max(
          Math.abs(x - centerX) - across * 1.1,
          Math.abs(y - (centerY + down + height * 0.13)) - height * 0.14
        )
      )
      const light = 1 - part + part * (darkest + (brightest - darkest) * lit)
      const noise = grain * Math.sqrt(-2 * Math.log(1 - random())) * Math.cos(6.283 * random())
      for (let channel = 0; channel < 3; channel++) {
        data[index * 4 + channel] = GROUND * light * (1 - block) + BLOCK[channel] * block + noise
      }
      data[index * 4 + 3] = 255
      if (part === 1 && block === 0) inside[index] = 1
    }
  }
  const picture = { data, width, height }
  return { picture: jpeg ? throughJPEG(picture, jpeg) : picture, inside }
}

/** Share of the part's own pixels that are gone from `image`. */
export function lostShare(image: { data: Uint8ClampedArray }, inside: Uint8Array): number {
  let all = 0
  let lost = 0
  for (let index = 0; index < inside.length; index++) {
    if (!inside[index]) continue
    all++
    if (image.data[index * 4 + 3] < 128) lost++
  }
  return lost / all
}
