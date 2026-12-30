import type { PenPoint } from '@open-pencil/pixels'
import type { Vector } from '@open-pencil/scene-graph/primitives'

type PointerPlace = Pick<PointerEvent, 'clientX' | 'clientY' | 'pressure' | 'pointerType'>

/** How hard a pointer presses, 0 to 1. Only a pen can tell: a mouse always reports a half. */
export function pointerPressure({
  pointerType,
  pressure
}: Pick<PointerEvent, 'pointerType' | 'pressure'>): number {
  return pointerType === 'pen' ? pressure : 1
}

/**
 * Every place the pointer was at since the last event, in the order it was there. A pen reports
 * far more often than the browser sends events, and curves need all of it.
 */
export function pointerTrail(
  event: PointerPlace & Partial<Pick<PointerEvent, 'getCoalescedEvents'>>,
  toPixel: (client: Vector) => Vector
): PenPoint[] {
  const merged = event.getCoalescedEvents?.() ?? []
  return (merged.length > 0 ? merged : [event]).map((place) => ({
    ...toPixel({ x: place.clientX, y: place.clientY }),
    pressure: pointerPressure(place)
  }))
}
