const KNOWN = 1
const WAITING = 2

/**
 * Carries colours outwards from known pixels, one ring of pixels per step. A pixel of a new ring
 * takes the average of its known neighbours among the eight around it. In the first ring they
 * count by their alpha, so colours that were hardly visible hardly matter; a filled pixel counts
 * fully. Only the colour is written; the alpha stays.
 *
 * `known` holds 1 for the pixels to start from and gets 1 for every pixel a colour came to. A
 * pixel depends on nothing farther away than `steps`.
 */
export function spreadColors(
  pixels: Uint32Array,
  known: Uint8Array,
  cols: number,
  steps: number
): void {
  const rows = cols > 0 ? pixels.length / cols : 0
  const eachNear = (at: number, visit: (near: number) => void) => {
    const x = at % cols
    const y = (at - x) / cols
    for (let py = Math.max(0, y - 1); py <= Math.min(rows - 1, y + 1); py++) {
      for (let px = Math.max(0, x - 1); px <= Math.min(cols - 1, x + 1); px++) {
        const near = py * cols + px
        if (near !== at) visit(near)
      }
    }
  }
  let ring: number[] = []
  for (let at = 0; at < known.length; at++) if (known[at] === KNOWN) ring.push(at)
  for (let step = 0; step < steps && ring.length > 0; step++) {
    const next: number[] = []
    const wait = (near: number) => {
      if (known[near] !== 0) return
      known[near] = WAITING
      next.push(near)
    }
    for (const at of ring) eachNear(at, wait)
    for (const at of next) {
      let r = 0
      let g = 0
      let b = 0
      let all = 0
      const add = (near: number) => {
        if (known[near] !== KNOWN) return
        const word = pixels[near]
        const weight = step === 0 ? word >>> 24 : 1
        r += (word & 255) * weight
        g += ((word >>> 8) & 255) * weight
        b += ((word >>> 16) & 255) * weight
        all += weight
      }
      eachNear(at, add)
      const color = Math.round(r / all) | (Math.round(g / all) << 8) | (Math.round(b / all) << 16)
      pixels[at] = ((pixels[at] & 0xff000000) | color) >>> 0
    }
    for (const at of next) known[at] = KNOWN
    ring = next
  }
}
