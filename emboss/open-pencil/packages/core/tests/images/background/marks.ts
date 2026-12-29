/**
 * What a result must reach, set before the first picture was measured. `inside` and `outside` leave
 * out the edge, which is every pixel the subject only partly covers and the pixels next to one.
 */
export const PASS_MARKS = {
  /** Largest share of the subject's pixels that may come out less than 90% opaque. */
  inside: 0.003,
  /** Largest share of the background's pixels that may come out more than 10% opaque. */
  outside: 0.003,
  /** Largest share of the edge's pixels whose opacity may be off by more than a quarter. */
  edge: 0.15,
  /** Largest mean difference along the edge from the true picture, of 255, on a contrasting ground. */
  fringe: 16
} as const

/** What the whole set must reach for the button to ship, and to ship without a stated limit. */
export const VERDICT_MARKS = {
  /** Share of the pictures it should do that it does, and does within the marks. */
  useful: 0.9,
  usefulWithLimits: 0.75,
  /** Pictures with an uneven border it may change without asking. */
  missedRefusals: 0,
  /** Pictures kept aside, of eight, that must come out right. */
  asideUseful: 7
} as const
