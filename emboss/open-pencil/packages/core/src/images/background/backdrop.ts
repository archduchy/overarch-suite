import type { RGBAImage } from './types'

/** How a colour channel runs across the picture: c0 + c1·x + c2·y + c3·x² + c4·xy + c5·y². */
type Surface = readonly [number, number, number, number, number, number]

/** The background's colour everywhere, as the picture's border shows it. */
export interface Backdrop {
  /** Red, green, and blue over x and y from -1 to 1. */
  surfaces: readonly [Surface, Surface, Surface]
  /** Share of the border that has this colour. */
  share: number
  /** Sides of the picture, of four, that show it along at least half their length. */
  sides: number
  /** How much its brightness changes across the picture, of 255. */
  range: number
  /** How far the border's own pixels stray from it, of 255. */
  spread: number
  /** Share of the border that is this colour or one other plain one, as of a table and a wall. */
  shareOfTwo: number
}

interface Samples {
  count: number
  x: Float32Array
  y: Float32Array
  colors: readonly [Float32Array, Float32Array, Float32Array]
}

const TERMS = 6
const FLAT: Surface = [0, 0, 0, 0, 0, 0]
const MOST_SAMPLES = 12_000
const TRIES = 240

/** Repeatable random numbers in [0, 1), so the same picture always gives the same result. */
function repeatable(seed: number): () => number {
  let state = seed
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0
    return state / 4294967296
  }
}

/** Squared difference between two colours, with brightness and hue apart. */
export function colorDistance2(red: number, green: number, blue: number): number {
  const luma = 0.299 * red + 0.587 * green + 0.114 * blue
  const cb = 0.564 * (blue - luma)
  const cr = 0.713 * (red - luma)
  return luma * luma + cb * cb + cr * cr
}

export function surfaceAt(surface: Surface, x: number, y: number): number {
  const [c0, c1, c2, c3, c4, c5] = surface
  return c0 + c1 * x + c2 * y + c3 * x * x + c4 * x * y + c5 * y * y
}

/** Reads the picture's border, a strip about 1% of its shorter side wide. */
function borderSamples({ data, width, height }: RGBAImage): Samples {
  const strip = Math.min(
    Math.ceil(Math.min(width, height) / 2),
    Math.max(2, Math.round(Math.min(width, height) * 0.012))
  )
  const total = width * height - Math.max(0, width - 2 * strip) * Math.max(0, height - 2 * strip)
  const every = Math.max(1, total / MOST_SAMPLES)
  const most = Math.ceil(total / every) + 1
  const x = new Float32Array(most)
  const y = new Float32Array(most)
  const colors = [new Float32Array(most), new Float32Array(most), new Float32Array(most)] as const
  let count = 0
  let seen = 0
  let next = 0
  const read = (column: number, row: number) => {
    if (seen++ < next || count >= most) return
    next += every
    const at = (row * width + column) * 4
    x[count] = (2 * column) / Math.max(1, width - 1) - 1
    y[count] = (2 * row) / Math.max(1, height - 1) - 1
    for (let channel = 0; channel < 3; channel++) colors[channel][count] = data[at + channel]
    count++
  }
  for (let row = 0; row < height; row++) {
    const whole = row < strip || row >= height - strip
    for (let column = 0; column < width; column++) {
      if (!whole && column === strip) column = Math.max(strip, width - strip)
      read(column, row)
    }
  }
  return { count, x, y, colors }
}

/** Solves a small symmetric system, or returns null when the samples do not settle it. */
function solve(matrix: number[][], values: number[]): number[] | null {
  const size = values.length
  for (let pivot = 0; pivot < size; pivot++) {
    let best = pivot
    for (let row = pivot + 1; row < size; row++) {
      if (Math.abs(matrix[row][pivot]) > Math.abs(matrix[best][pivot])) best = row
    }
    if (Math.abs(matrix[best][pivot]) < 1e-7) return null
    ;[matrix[pivot], matrix[best]] = [matrix[best], matrix[pivot]]
    ;[values[pivot], values[best]] = [values[best], values[pivot]]
    for (let row = pivot + 1; row < size; row++) {
      const factor = matrix[row][pivot] / matrix[pivot][pivot]
      for (let column = pivot; column < size; column++) {
        matrix[row][column] -= factor * matrix[pivot][column]
      }
      values[row] -= factor * values[pivot]
    }
  }
  const solution = values.map(() => 0)
  for (let row = size - 1; row >= 0; row--) {
    let rest = values[row]
    for (let column = row + 1; column < size; column++)
      rest -= matrix[row][column] * solution[column]
    solution[row] = rest / matrix[row][row]
  }
  return solution
}

function surfaceOf([c0, c1, c2, c3 = 0, c4 = 0, c5 = 0]: number[]): Surface {
  return [c0, c1, c2, c3, c4, c5]
}

/** The surface that fits the kept samples best, with a slight pull towards an even colour. */
function fit(samples: Samples, kept: Uint8Array): Backdrop['surfaces'] | null {
  const normal = FLAT.map(() => [...FLAT])
  const sums = samples.colors.map(() => [...FLAT])
  let count = 0
  for (let index = 0; index < samples.count; index++) {
    if (!kept[index]) continue
    count++
    const x = samples.x[index]
    const y = samples.y[index]
    const terms = [1, x, y, x * x, x * y, y * y]
    for (let row = 0; row < TERMS; row++) {
      for (let column = 0; column < TERMS; column++)
        normal[row][column] += terms[row] * terms[column]
      samples.colors.forEach((color, channel) => (sums[channel][row] += terms[row] * color[index]))
    }
  }
  if (count < TERMS) return null
  for (let term = 1; term < TERMS; term++) normal[term][term] += count * 1e-3
  const fitted = sums.map((sum) =>
    solve(
      normal.map((row) => [...row]),
      [...sum]
    )
  )
  const [red, green, blue] = fitted.map((terms) => terms && surfaceOf(terms))
  return red && green && blue ? [red, green, blue] : null
}

/** Marks the samples within `reach` of the surfaces and returns how many there are. */
function near(
  samples: Samples,
  surfaces: Backdrop['surfaces'],
  reach: number,
  kept: Uint8Array
): number {
  const [red, green, blue] = surfaces
  const reach2 = reach * reach
  let count = 0
  for (let index = 0; index < samples.count; index++) {
    const x = samples.x[index]
    const y = samples.y[index]
    const distance2 = colorDistance2(
      samples.colors[0][index] - surfaceAt(red, x, y),
      samples.colors[1][index] - surfaceAt(green, x, y),
      samples.colors[2][index] - surfaceAt(blue, x, y)
    )
    kept[index] = distance2 <= reach2 ? 1 : 0
    count += kept[index]
  }
  return count
}

/** How much neighbouring border pixels differ, which is the grain, whatever the colour does. */
function grainOf({ data, width, height }: RGBAImage): number {
  const steps: number[] = []
  const every = Math.max(1, Math.floor((2 * (width + height)) / 4000))
  const read = (at: number, next: number) => {
    steps.push(
      Math.sqrt(
        colorDistance2(
          data[at] - data[next],
          data[at + 1] - data[next + 1],
          data[at + 2] - data[next + 2]
        )
      )
    )
  }
  for (const row of [0, height - 1]) {
    for (let column = 0; column + 1 < width; column += every) {
      const at = (row * width + column) * 4
      read(at, at + 4)
    }
  }
  for (const column of [0, width - 1]) {
    for (let row = 0; row + 1 < height; row += every) {
      const at = (row * width + column) * 4
      read(at, at + width * 4)
    }
  }
  steps.sort((a, b) => a - b)
  return steps.length ? steps[Math.floor(steps.length * 0.6)] / Math.SQRT2 : 0
}

/** Colour strays this far at most and still counts as one even background. */
const WIDEST_REACH = 24

/**
 * Finds the background's colour from the picture's border. The border may also show the subject:
 * the colour most of it agrees on wins, and `share` says how much that is.
 */
export function findBackdrop(image: RGBAImage): Backdrop {
  const samples = borderSamples(image)
  const reach = Math.min(WIDEST_REACH, 7 + 3 * grainOf(image))
  const { surfaces, kept, count } = commonColour(samples, reach)
  return {
    surfaces,
    share: samples.count ? count / samples.count : 0,
    sides: sidesOf(samples, kept),
    range: rangeOf(surfaces),
    spread: spreadOf(samples, surfaces, kept),
    shareOfTwo: shareOfTwo(samples, kept, reach)
  }
}

/** Two shaded colours, as a wall and a table have, or two even ones, as stripes have. */
function shareOfTwo(samples: Samples, kept: Uint8Array, reach: number): number {
  if (samples.count === 0) return 0
  const rest = without(samples, kept)
  const shaded = samples.count - rest.count + commonColour(rest, reach).count
  const first = commonColour(samples, reach, 'even')
  const even = first.count + commonColour(without(samples, first.kept), reach, 'even').count
  return Math.max(shaded, even) / samples.count
}

/** The samples that are not `kept`. */
function without(samples: Samples, kept: Uint8Array): Samples {
  const rest = (_: number, index: number) => kept[index] === 0
  const [red, green, blue] = samples.colors.map((color) =>
    color.subarray(0, samples.count).filter(rest)
  )
  const x = samples.x.subarray(0, samples.count).filter(rest)
  const y = samples.y.subarray(0, samples.count).filter(rest)
  return { count: x.length, x, y, colors: [red, green, blue] }
}

/** The even or evenly changing colour that most of the samples agree on, and which those are. */
function commonColour(samples: Samples, reach: number, light: 'shaded' | 'even' = 'shaded') {
  const kept = new Uint8Array(samples.count)
  const random = repeatable(20_251)
  let best: Backdrop['surfaces'] = [FLAT, FLAT, FLAT]
  let bestCount = -1
  const consider = (surfaces: Backdrop['surfaces'] | null) => {
    if (!surfaces) return
    const count = near(samples, surfaces, reach, kept)
    if (count <= bestCount) return
    bestCount = count
    best = surfaces
  }
  if (light === 'shaded') consider(fit(samples, new Uint8Array(samples.count).fill(1)))
  const pick = () => Math.floor(random() * samples.count)
  for (let attempt = 0; attempt < TRIES && samples.count > 0; attempt++) {
    // One colour everywhere, or a colour that changes evenly between three places.
    const places = light === 'even' || attempt % 3 === 0 ? [pick()] : [pick(), pick(), pick()]
    consider(planeThrough(samples, places))
  }
  if (light === 'shaded') {
    for (let round = 0; round < 6; round++) {
      near(samples, best, reach, kept)
      consider(fit(samples, kept))
    }
    near(samples, best, reach, kept)
    best = fit(samples, kept) ?? best
  }
  return { surfaces: best, kept, count: near(samples, best, reach, kept) }
}

function rangeOf(surfaces: Backdrop['surfaces']): number {
  let least = Infinity
  let most = -Infinity
  for (const x of [-1, 0, 1]) {
    for (const y of [-1, 0, 1]) {
      const [red, green, blue] = surfaces.map((surface) => surfaceAt(surface, x, y))
      const light = 0.299 * red + 0.587 * green + 0.114 * blue
      least = Math.min(least, light)
      most = Math.max(most, light)
    }
  }
  return most - least
}

/** How many sides of the picture have at least half of their samples kept. */
function sidesOf(samples: Samples, kept: Uint8Array): number {
  const seen = [0, 0, 0, 0]
  const plain = [0, 0, 0, 0]
  for (let index = 0; index < samples.count; index++) {
    const x = samples.x[index]
    const y = samples.y[index]
    let side = x < 0 ? 0 : 1
    if (Math.abs(y) > Math.abs(x)) side = y < 0 ? 2 : 3
    seen[side]++
    plain[side] += kept[index]
  }
  return plain.filter((count, side) => count >= seen[side] / 2).length
}

function planeThrough(samples: Samples, places: number[]): Backdrop['surfaces'] | null {
  if (places.length === 1) {
    const [at] = places
    const [red, green, blue] = samples.colors
    return [
      [red[at], 0, 0, 0, 0, 0],
      [green[at], 0, 0, 0, 0, 0],
      [blue[at], 0, 0, 0, 0, 0]
    ]
  }
  const planes = samples.colors.map((color) =>
    solve(
      places.map((at) => [1, samples.x[at], samples.y[at]]),
      places.map((at) => color[at])
    )
  )
  const [red, green, blue] = planes.map((plane) => plane && surfaceOf(plane))
  return red && green && blue ? [red, green, blue] : null
}

function spreadOf(samples: Samples, surfaces: Backdrop['surfaces'], kept: Uint8Array): number {
  let sum = 0
  let count = 0
  for (let index = 0; index < samples.count; index++) {
    if (!kept[index]) continue
    const x = samples.x[index]
    const y = samples.y[index]
    sum += colorDistance2(
      samples.colors[0][index] - surfaceAt(surfaces[0], x, y),
      samples.colors[1][index] - surfaceAt(surfaces[1], x, y),
      samples.colors[2][index] - surfaceAt(surfaces[2], x, y)
    )
    count++
  }
  return count ? Math.sqrt(sum / count) : 0
}
