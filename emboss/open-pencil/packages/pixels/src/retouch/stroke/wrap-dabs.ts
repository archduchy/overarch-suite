import { DAB_FIELDS } from '#pixels/stroke/brush'

import { modulo, type Wrap } from '../source'

/** The most copies of a dab along one side; a tip that needs more is refused. */
const MOST = 8

export function checkWrap(size: number, width: number, height: number, wrap: Wrap): void {
  const small = (wrap.x && size > width * MOST) || (wrap.y && size > height * MOST)
  if (small) throw new RangeError('The brush is too big to paint across the edges of this picture')
}

/** Adds the places along one side where a dab touches the picture, coming round again. */
function places(at: number, far: number, size: number, wrap: boolean, out: number[]): void {
  out.length = 0
  if (!wrap) {
    out.push(at)
    return
  }
  const first = modulo(at, size)
  const back = Math.floor((first + far) / size)
  for (let v = first - back * size; v - far < size; v += size) out.push(v)
}

/**
 * Every dab again wherever it leaves the picture on one side and comes in on the other, so what
 * is painted across an edge meets itself when the picture is laid side by side. `turns`, when
 * given, gets two numbers per dab: how many picture widths and heights further along the pen
 * really was.
 */
export function wrapDabs(
  dabs: Float64Array<ArrayBuffer>,
  width: number,
  height: number,
  wrap: Wrap,
  turns?: number[]
): Float64Array<ArrayBuffer> {
  if ((!wrap.x && !wrap.y) || width === 0 || height === 0) return dabs
  const out: number[] = []
  const xs: number[] = []
  const ys: number[] = []
  for (let i = 0; i < dabs.length; i += DAB_FIELDS) {
    const far = Math.max(0.5, dabs[i + 2]) + 0.5
    places(dabs[i], far, width, wrap.x, xs)
    places(dabs[i + 1], far, height, wrap.y, ys)
    for (const y of ys) {
      for (const x of xs) {
        out.push(x, y, dabs[i + 2], dabs[i + 3], dabs[i + 4])
        turns?.push(Math.round((dabs[i] - x) / width), Math.round((dabs[i + 1] - y) / height))
      }
    }
  }
  return Float64Array.from(out)
}
