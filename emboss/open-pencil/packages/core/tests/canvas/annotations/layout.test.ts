import { describe, expect, test } from 'bun:test'

import {
  hitTestAnnotations,
  placeAnnotationCards,
  type AnnotationCard
} from '#core/canvas/annotations/layout'

const frame = { x: 0, y: 0, width: 400, height: 400 }
const size = { width: 100, height: 40 }

function card(nodeId: string, x: number, y: number, within = frame): AnnotationCard {
  return {
    ref: { kind: 'annotation', nodeId, index: 0 },
    layer: { x, y, width: 20, height: 20 },
    frame: within,
    size
  }
}

describe('annotation cards', () => {
  test('stand outside the frame, on the side nearer to their layer', () => {
    const [left] = placeAnnotationCards([card('a', 10, 50)])
    const [right] = placeAnnotationCards([card('b', 350, 50)])
    expect(left.rect.x + left.rect.width).toBeLessThan(0)
    expect(right.rect.x).toBeGreaterThan(400)
    expect(right.rect.y).toBe(50)
    expect(right.leader?.from).toEqual({ x: 370, y: 60 })
  })

  test('cards of one side never cover each other', () => {
    const [first, second] = placeAnnotationCards([card('b', 350, 60), card('a', 350, 50)])
    expect(first.ref).toMatchObject({ nodeId: 'a' })
    expect(second.rect.y).toBeGreaterThan(first.rect.y + first.rect.height)
  })

  test('a frame shown small has dots instead, which a click still takes', () => {
    const small = { x: 0, y: 0, width: 60, height: 60 }
    const placed = placeAnnotationCards([card('a', 10, 10, small)])
    expect(placed[0].leader).toBeNull()
    const { x, y } = placed[0].rect
    expect(hitTestAnnotations(placed, x + 2, y + 2)?.ref).toEqual(placed[0].ref)
    expect(hitTestAnnotations(placed, x - 5, y)).toBeNull()
  })
})
