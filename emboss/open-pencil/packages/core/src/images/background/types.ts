/** A picture's pixels: red, green, blue, and opacity, a byte each, colour not multiplied by opacity. */
export interface RGBAImage {
  data: Uint8ClampedArray
  width: number
  height: number
}

export interface RemovalOptions {
  /** How different from the border a colour may be and still go, from 0 to 1. */
  strength: number
  /** Whether background showing through the subject, as in a ring, goes too. */
  holes: boolean
}

export const DEFAULT_REMOVAL: Readonly<RemovalOptions> = { strength: 0.5, holes: false }

/**
 * Whether the picture's border settles what is background: `sure`, or why a person should look
 * first. `uneven`: the border shows more than one colour. `faint`: part of the subject is nearly
 * the background's colour. `shaded`: a dark shadow, or a part of the subject as smooth as one,
 * touches the background.
 */
export type RemovalDoubt = 'uneven' | 'faint' | 'shaded'

export type RemovalResult =
  | {
      status: 'done'
      image: RGBAImage
      /** Why a person should look at the result before it is used; null when nothing speaks against it. */
      doubt: RemovalDoubt | null
      /** Share of the picture that went. */
      removed: number
      /** Whether background shows through the subject; it goes only when asked for. */
      holes: boolean
    }
  /** `busy`: no plain border to go by. `clear`: it has no background. `empty`: nothing would stay. */
  | { status: 'refused'; reason: 'busy' | 'clear' | 'empty' }
