import type { Rect, Size, Vector } from '@open-pencil/scene-graph/primitives'

import type { AnnotationHits, AnnotationRef, PlacedAnnotation } from './types'

/** From a frame's side to the cards beside it. */
export const CARD_FRAME_GAP = 28
/** Between two cards on one side of a frame. */
const CARD_GAP = 6
/** A frame narrower than this on screen shows its notes as dots. */
const COMPACT_FRAME_WIDTH = 140
const DOT_SIZE = 12

/** A note to place, by the screen boxes of its layer and of the top-level frame around it. */
export interface AnnotationCard {
  ref: AnnotationRef
  layer: Rect
  frame: Rect
  size: Size
}

export interface PlacedCard extends PlacedAnnotation {
  /** Where the leader line leaves the layer, and where it meets the card; null for a dot. */
  leader: { from: Vector; to: Vector } | null
}

function placeDots(cards: readonly AnnotationCard[]): PlacedCard[] {
  const used = new Map<string, number>()
  return cards.map(({ ref, layer }) => {
    const key = `${layer.x},${layer.y},${layer.width}`
    const nth = used.get(key) ?? 0
    used.set(key, nth + 1)
    return {
      ref,
      rect: {
        x: layer.x + layer.width - DOT_SIZE / 2 - nth * (DOT_SIZE + 2),
        y: layer.y - DOT_SIZE / 2,
        width: DOT_SIZE,
        height: DOT_SIZE
      },
      leader: null
    }
  })
}

/**
 * Puts cards outside their top-level frame, as Figma does: on the side nearer to the layer, level
 * with it, and moved down past the cards above, so none covers another.
 */
export function placeAnnotationCards(cards: readonly AnnotationCard[]): PlacedCard[] {
  const columns = new Map<string, AnnotationCard[]>()
  const small: AnnotationCard[] = []
  for (const card of cards) {
    if (card.frame.width < COMPACT_FRAME_WIDTH) {
      small.push(card)
      continue
    }
    const { layer, frame } = card
    const left = layer.x + layer.width / 2 < frame.x + frame.width / 2
    const key = `${left ? 'left' : 'right'}:${frame.x},${frame.y},${frame.width},${frame.height}`
    const column = columns.get(key)
    if (column) column.push(card)
    else columns.set(key, [card])
  }
  const placed = placeDots(small)
  for (const [key, column] of columns) {
    const left = key.startsWith('left')
    let free = -Infinity
    for (const { ref, layer, frame, size } of column.toSorted((a, b) => a.layer.y - b.layer.y)) {
      const x = left
        ? frame.x - CARD_FRAME_GAP - size.width
        : frame.x + frame.width + CARD_FRAME_GAP
      const y = Math.max(layer.y, free)
      free = y + size.height + CARD_GAP
      const from = { x: left ? layer.x : layer.x + layer.width, y: layer.y + layer.height / 2 }
      const to = { x: left ? x + size.width : x, y: y + Math.min(size.height / 2, 14) }
      placed.push({ ref, rect: { x, y, ...size }, leader: { from, to } })
    }
  }
  return placed
}

/** The note or measurement drawn under a screen point, topmost first. */
export function hitTestAnnotations(
  hits: AnnotationHits,
  x: number,
  y: number
): PlacedAnnotation | null {
  return (
    hits.find(
      ({ rect }) =>
        x >= rect.x && x <= rect.x + rect.width && y >= rect.y && y <= rect.y + rect.height
    ) ?? null
  )
}

export function sameAnnotation(
  a: AnnotationRef | null | undefined,
  b: AnnotationRef | null | undefined
): boolean {
  if (!a || !b) return false
  if (a.kind === 'measurement') return b.kind === 'measurement' && a.id === b.id
  return b.kind === 'annotation' && a.nodeId === b.nodeId && a.index === b.index
}
