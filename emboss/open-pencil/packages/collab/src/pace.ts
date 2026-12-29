// How often this peer's steps of an edit that goes on, such as a drag, reach the room.
import { clamp } from 'es-toolkit/math'

/**
 * A room keeps something of every step it is sent, about this much for each layer beside its
 * values.
 */
export const BYTES_PER_LAYER = 400
/**
 * A drag, a slider or a colour picker changes the same layers with every frame. Its steps go as
 * they come at first, which is all of a short one or of one with few layers. After so many bytes
 * they go only as often as keeps a minute to about as much, whatever is dragged. A step with
 * large values is work for everyone who is sent them, so the next one waits for that at any time.
 */
const AT_ONCE_BYTES = 6_000_000
const LARGE_VALUES_BYTES = 48_000
const BYTES_PER_MS = 160
const LONGEST_PAUSE_MS = 500

export type Pace = ReturnType<typeof createPace>

export function createPace(atOnceBytes = AT_ONCE_BYTES) {
  let left = atOnceBytes
  let at = performance.now()
  /** Until when the last step holds the next one, if it was a large one. */
  let heldUntil = at
  function refill() {
    const now = performance.now()
    left = Math.min(atOnceBytes, left + (now - at) * BYTES_PER_MS)
    at = now
  }
  return {
    /** Hears how much a step had the room keep, and how large it was on its way there. */
    spend(bytes: number, sent: number) {
      refill()
      left = Math.max(left - bytes, -LONGEST_PAUSE_MS * BYTES_PER_MS)
      if (sent >= LARGE_VALUES_BYTES) heldUntil = at + sent / BYTES_PER_MS
    },
    /** How long the next step waits, in milliseconds. */
    pause(): number {
      refill()
      return clamp(Math.max(-left / BYTES_PER_MS, heldUntil - at), 0, LONGEST_PAUSE_MS)
    }
  }
}
