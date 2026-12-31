/** Numbers from 0 to 1 that are the same ones for the same seed (mulberry32). */
export function seededRandom(seed: number): () => number {
  let state = Math.trunc(seed) >>> 0
  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let mixed = Math.imul(state ^ (state >>> 15), state | 1)
    mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61)
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 0x1_0000_0000
  }
}

/** One number from 0 to 1 for a whole-numbered place, the same one for the same seed. */
export function valueAt(seed: number, x: number, y = 0): number {
  let mixed = Math.imul(x, 0x1f1f1f1f) ^ Math.imul(y, 0x5f356495) ^ Math.imul(seed, 0x27d4eb2d)
  mixed = Math.imul(mixed ^ (mixed >>> 15), 0x2c1b3c6d)
  mixed = Math.imul(mixed ^ (mixed >>> 12), 0x297a2d39)
  return ((mixed ^ (mixed >>> 15)) >>> 0) / 0x1_0000_0000
}

const eased = (share: number) => share * share * share * (share * (share * 6 - 15) + 10)

const mix = (from: number, to: number, share: number) => from + (to - from) * share

/** Noise that changes smoothly over about one unit, from -1 to 1. */
export function smoothNoise(seed: number, x: number, y = 0): number {
  const [left, top] = [Math.floor(x), Math.floor(y)]
  const [across, down] = [eased(x - left), eased(y - top)]
  const row = (at: number) => mix(valueAt(seed, left, at), valueAt(seed, left + 1, at), across)
  return mix(row(top), row(top + 1), down) * 2 - 1
}

/** Smooth noise from -1 to 1 that starts again after `columns` and `rows`, so its picture tiles. */
export function tiledNoise(
  seed: number,
  x: number,
  y: number,
  { columns, rows }: { columns: number; rows: number }
): number {
  const [left, top] = [Math.floor(x), Math.floor(y)]
  const [across, down] = [eased(x - left), eased(y - top)]
  const wrapped = (value: number, count: number) => ((value % count) + count) % count
  const corner = (column: number, row: number) =>
    valueAt(seed, wrapped(column, columns), wrapped(row, rows))
  const row = (at: number) => mix(corner(left, at), corner(left + 1, at), across)
  return mix(row(top), row(top + 1), down) * 2 - 1
}
