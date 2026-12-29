/** A box in the window, as `getBoundingClientRect` gives it. */
export interface Box {
  top: number
  right: number
  bottom: number
  left: number
}

/** The thinnest a surface starts from, so the outline has an edge to grow from. */
const THIN = 2
/** Half the height of the flat bar a surface opens from when nothing was pressed. */
const HALF_BAR = 5

/** The stretch of `from` that lies in `to`, or a thin one at the end of `to` nearest to it. */
function overlap(from: [number, number], to: [number, number]): [number, number] {
  const start = Math.max(from[0], to[0])
  const end = Math.min(from[1], to[1])
  if (end - start >= THIN) return [start, end]
  return from[1] <= to[0] + THIN ? [to[0], to[0] + THIN] : [to[1] - THIN, to[1]]
}

/** The part of the pressed `source` a surface at `surface` grows out of; a flat bar without one. */
export function growthStart(surface: Box, source: Box | null): Box {
  if (!source) {
    const middle = (surface.top + surface.bottom) / 2
    const half = Math.min(HALF_BAR, (surface.bottom - surface.top) / 2)
    return { ...surface, top: middle - half, bottom: middle + half }
  }
  const [left, right] = overlap([source.left, source.right], [surface.left, surface.right])
  const [top, bottom] = overlap([source.top, source.bottom], [surface.top, surface.bottom])
  return { top, right, bottom, left }
}

/** How far `inner` lies inside `surface` on each side, as the variables `chrome-grow` reads. */
export function growthInsets(surface: Box, inner: Box): Record<string, string> {
  return {
    '--grow-top': `${inner.top - surface.top}px`,
    '--grow-right': `${surface.right - inner.right}px`,
    '--grow-bottom': `${surface.bottom - inner.bottom}px`,
    '--grow-left': `${inner.left - surface.left}px`
  }
}
