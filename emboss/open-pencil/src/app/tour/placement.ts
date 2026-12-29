import type { Rect, Vector } from '@open-pencil/scene-graph/primitives'

export interface CardSpace {
  window: { width: number; height: number }
  card: { width: number; height: number }
  /** What the step is about, in the window, which the card never covers. */
  target: Rect | null
  /** What the target is a part of: the card stands beside all of it where there is room. */
  around?: Rect | null
  /** What the card keeps clear of where it can, such as an open picker or the toolbar. */
  avoid?: readonly Rect[]
  /** Where the card is, which it keeps while that is as good as any other place. */
  current?: CardSpot | null
}

const SIDES = ['left', 'right', 'bottom', 'top'] as const
const ALIGNS = ['center', 'start', 'end'] as const
const CORNERS = ['bottom-left', 'top-left', 'top-right', 'bottom-right'] as const

/** Beside the target and how it lines up with it, or a corner of the window. */
export type CardSpot =
  | `${(typeof SIDES)[number]}-${(typeof ALIGNS)[number]}`
  | (typeof CORNERS)[number]

export interface CardPlace extends Vector {
  spot: CardSpot
}

/** Between the card and what it points at. */
const GAP = 14
/** Between the card and the window's edges. */
const EDGE = 12
/** A corner points at nothing, so any spot beside the target that is as clear goes first. */
const CORNER_COST = 2000
/** What keeping the card where it is may cost, so it does not jump back and forth. */
const STAY = 1500

/** How much of two places in the window is the same. */
export function overlap(a: Rect, b: Rect): number {
  const width = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x)
  const height = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y)
  return width > 0 && height > 0 ? width * height : 0
}

function clamp(value: number, size: number, room: number): number {
  return Math.round(Math.max(EDGE, Math.min(value, room - size - EDGE)))
}

function along(start: number, length: number, size: number, align: (typeof ALIGNS)[number]) {
  if (align === 'start') return start
  return align === 'end' ? start + length - size : start + (length - size) / 2
}

function besideTarget(target: Rect, { card, window, around }: CardSpace): CardPlace[] {
  const { x, y, width, height } = target
  const whole = around ?? target
  return SIDES.flatMap((side) =>
    ALIGNS.map((align) => {
      const at =
        side === 'left' || side === 'right'
          ? {
              x: side === 'left' ? whole.x - card.width - GAP : whole.x + whole.width + GAP,
              y: along(y, height, card.height, align)
            }
          : {
              x: along(x, width, card.width, align),
              y: side === 'top' ? y - card.height - GAP : y + height + GAP
            }
      return {
        spot: `${side}-${align}` as const,
        x: clamp(at.x, card.width, window.width),
        y: clamp(at.y, card.height, window.height)
      }
    })
  )
}

function inCorners({ card, window }: CardSpace): CardPlace[] {
  return CORNERS.map((spot) => ({
    spot,
    x: clamp(spot.endsWith('left') ? 0 : window.width, card.width, window.width),
    y: clamp(spot.startsWith('top') ? 0 : window.height, card.height, window.height)
  }))
}

/**
 * Where the card goes: beside what the step is about, in the spot that covers the least else. It
 * covers the target only when that fills the window so that no spot is free of it, and then as
 * little of it as can be.
 */
export function placeCard(space: CardSpace): CardPlace {
  const { card, target, around, avoid = [], current } = space
  const others = around ? [...avoid, around] : avoid
  const corners = inCorners(space)
  const places = target ? [...besideTarget(target, space), ...corners] : corners
  const cost = (place: CardPlace): number => {
    const box = { x: place.x, y: place.y, ...card }
    const covered = target ? overlap(box, target) : 0
    const beneath = others.reduce((sum, rect) => sum + overlap(box, rect), 0)
    const corner = target && (CORNERS as readonly string[]).includes(place.spot) ? CORNER_COST : 0
    // No amount of anything else makes up for covering the target.
    return covered * 10_000 + beneath + corner - (place.spot === current ? STAY : 0)
  }
  return places.reduce((best, place) => (cost(place) < cost(best) ? place : best))
}
