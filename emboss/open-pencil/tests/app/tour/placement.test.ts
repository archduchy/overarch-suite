import { describe, expect, test } from 'bun:test'

import type { Rect } from '@open-pencil/scene-graph/primitives'

import { placeCard, type CardPlace } from '@/app/tour'

const card = { width: 312, height: 220 }

function covers(place: CardPlace, rect: Rect): boolean {
  return (
    place.x < rect.x + rect.width &&
    rect.x < place.x + card.width &&
    place.y < rect.y + rect.height &&
    rect.y < place.y + card.height
  )
}

describe('where the card goes', () => {
  test('never on the target, and always whole in the window, from 800 wide up', () => {
    for (const window of [
      { width: 800, height: 600 },
      { width: 1280, height: 800 },
      { width: 1920, height: 1080 }
    ]) {
      const targets: Rect[] = [
        { x: window.width - 240, y: 300, width: 240, height: 130 },
        { x: window.width - 240, y: window.height - 40, width: 240, height: 40 },
        { x: 380, y: 120, width: 270, height: 44 },
        { x: 440, y: 260, width: 96, height: 96 },
        { x: 0, y: 0, width: 40, height: 40 }
      ]
      for (const target of targets) {
        const place = placeCard({ window, card, target })
        expect({ target, covers: covers(place, target) }).toEqual({ target, covers: false })
        expect(place.x).toBeGreaterThanOrEqual(0)
        expect(place.y).toBeGreaterThanOrEqual(0)
        expect(place.x + card.width).toBeLessThanOrEqual(window.width)
        expect(place.y + card.height).toBeLessThanOrEqual(window.height)
      }
    }
  })

  test('keeps clear of an open picker beside the target', () => {
    const window = { width: 1280, height: 800 }
    const target = { x: 1040, y: 300, width: 240, height: 130 }
    const picker = { x: 780, y: 250, width: 250, height: 420 }
    expect(covers(placeCard({ window, card, target }), picker)).toBe(true)
    expect(covers(placeCard({ window, card, target, avoid: [picker] }), picker)).toBe(false)
  })

  test('stands beside the whole drawing the target is in', () => {
    const window = { width: 1280, height: 800 }
    const around = { x: 500, y: 100, width: 300, height: 500 }
    const target = { x: 600, y: 300, width: 90, height: 90 }
    expect(covers(placeCard({ window, card, target, around }), around)).toBe(false)
  })

  test('stays on its side of the target while that is as good', () => {
    const window = { width: 1280, height: 800 }
    const target = { x: 600, y: 300, width: 90, height: 90 }
    const first = placeCard({ window, card, target })
    const moved = { ...target, x: target.x + 40 }
    expect(placeCard({ window, card, target: moved, current: first.spot }).spot).toBe(first.spot)
    expect(placeCard({ window, card, target, current: 'right-center' }).spot).toBe('right-center')
  })

  test('covers as little as it can of a target that fills the window', () => {
    const window = { width: 800, height: 600 }
    const target = { x: 0, y: 0, width: 800, height: 600 }
    const place = placeCard({ window, card, target })
    expect(place.x + card.width).toBeLessThanOrEqual(window.width)
    expect(place.y + card.height).toBeLessThanOrEqual(window.height)
  })

  test('rests in a corner when there is nothing to point at', () => {
    const place = placeCard({ window: { width: 1280, height: 800 }, card, target: null })
    expect(place.spot).toBe('bottom-left')
  })
})
