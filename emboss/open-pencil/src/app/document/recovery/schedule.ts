/**
 * When a document's next recovery copy is written. A copy waits for a pause in editing, and
 * editing that goes on without one gets a copy at most `maxWaitMs` after its first unsaved edit.
 * Writing a copy reads the whole document on the main thread, which in a file of thousands of
 * layers holds up the editor for a noticeable moment, so a copy also waits `costSpacing` times as
 * long as the last one took: copies then take a bounded share of the time whatever the document's
 * size, and small documents keep the pace their quick copies allow.
 */
export interface RecoveryCopyTiming {
  /** The pause in editing a copy waits for. */
  quietMs: number
  /** The longest editing goes on without a copy, for a document whose copies are quick. */
  maxWaitMs: number
  /** How many times its own duration a copy keeps the next one waiting. */
  costSpacing: number
}

/**
 * After a person's edit. Closing the window ends the page before a copy begun then is written, so
 * what was drawn since the last pause is lost with it: the pause is short, and the cost of a large
 * document's copies is left to `costSpacing`.
 */
export const RECOVERY_COPY_TIMING: RecoveryCopyTiming = {
  quietMs: 1000,
  maxWaitMs: 5000,
  costSpacing: 10
}

/**
 * After an agent's edit: it was told the edit is done and goes on from there, so a crash a second
 * later must not undo it. Its edits come in one piece each, with no drag a copy could hold up.
 */
export const AGENT_COPY_TIMING: RecoveryCopyTiming = {
  quietMs: 250,
  maxWaitMs: 600,
  costSpacing: 5
}

/** The last copy written: when it started and how long it took, in milliseconds. */
export interface RecoveryCopyCost {
  started: number
  duration: number
}

/** How long from `now` the last copy's cost keeps the next one waiting. */
export function recoveryCopySpacingLeft(
  now: number,
  last: RecoveryCopyCost | null,
  timing: RecoveryCopyTiming = RECOVERY_COPY_TIMING
): number {
  return last ? Math.max(0, last.started + last.duration * timing.costSpacing - now) : 0
}

/**
 * How long from `now` until the next copy, for edits unsaved since `pendingSince`, the last one
 * made at `now`.
 */
export function recoveryCopyDelay(
  now: number,
  pendingSince: number,
  last: RecoveryCopyCost | null,
  timing: RecoveryCopyTiming = RECOVERY_COPY_TIMING
): number {
  const spacing = (last?.duration ?? 0) * timing.costSpacing
  const latest = pendingSince + Math.max(timing.maxWaitMs, spacing)
  const due = Math.min(now + timing.quietMs, latest)
  return Math.max(due - now, recoveryCopySpacingLeft(now, last, timing))
}
