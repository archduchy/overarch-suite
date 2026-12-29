import { createPresentActions } from './present'
import { createPrototypeActions } from './prototype'
import { createPrototypeDeviceActions } from './prototype/device'
import { createPrototypePlayActions } from './prototype/play'
import type { EditorContext } from './types'

/** What plays over the whole window: a deck's slides, and a design's prototype with its editing. */
export function createPresentationActions(ctx: EditorContext) {
  const slides = createPresentActions(ctx)
  const prototype = createPrototypePlayActions(ctx)
  return {
    ...slides,
    ...createPrototypeActions(ctx),
    ...createPrototypeDeviceActions(ctx),
    ...prototype,
    /** Ends whichever plays. */
    stopPresenting(): void {
      slides.stopPresenting()
      prototype.stopPrototype()
    }
  }
}
