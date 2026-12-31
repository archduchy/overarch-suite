import type { RemovalDoubt, RemovalOptions } from '@open-pencil/core/images'

/** What the page asks the background worker: first the picture, then any number of tries on it. */
export type BackgroundRequest =
  | { type: 'load'; bytes: Uint8Array<ArrayBuffer> }
  | { type: 'remove'; id: number; options: RemovalOptions }

/** What a layer keeps to change a removal afterwards, each as a PNG of the picture's size. */
export interface KeptParts {
  /** The picture with nothing hidden; null when it is the one that was given. */
  colors: Uint8Array<ArrayBuffer> | null
  /** Black where the background was. */
  mask: Uint8Array<ArrayBuffer>
}

/** The picture without its background, as a PNG, or why there is none. */
export type BackgroundOutcome =
  | {
      status: 'done'
      png: Uint8Array<ArrayBuffer>
      /** Null for a picture too large to keep it whole as well: there the background is cut off. */
      parts: KeptParts | null
      doubt: RemovalDoubt | null
      /** Share of the picture that went, from 0 to 1. */
      removed: number
      /** Whether background shows through the subject, gone or not. */
      holes: boolean
    }
  | { status: 'refused'; reason: 'busy' | 'clear' | 'empty' | 'too-large' }

export type BackgroundResponse =
  | { type: 'outcome'; id: number; outcome: BackgroundOutcome }
  | { type: 'failed'; id: number; error: string }
