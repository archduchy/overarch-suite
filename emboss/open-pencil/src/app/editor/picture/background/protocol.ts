import type { RemovalDoubt, RemovalOptions } from '@open-pencil/core/images'

/** What the page asks the background worker: first the picture, then any number of tries on it. */
export type BackgroundRequest =
  | { type: 'load'; bytes: Uint8Array<ArrayBuffer> }
  | { type: 'remove'; id: number; options: RemovalOptions }

/** The picture without its background, as a PNG, or why there is none. */
export type BackgroundOutcome =
  | {
      status: 'done'
      png: Uint8Array<ArrayBuffer>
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
