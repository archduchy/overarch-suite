import type { WindowAsk } from './link'

/**
 * Answers the window's wish to close with the app's own question about unsaved work. The window
 * asks again when the person does, as with a second Alt+F4: the question already open then stays
 * the only one, and the window hears that it is still waited for.
 */
export function createWindowCloser(app: {
  /** Whether closing now would lose something, so there is a question to ask. */
  asks: () => boolean
  /** Tidies up when there is nothing to ask; it fails for nobody and takes a moment at most. */
  release: () => Promise<void>
  /** Saves what is saved last, as a chat's reply under way; it fails for nobody and is bounded. */
  settle: () => Promise<void>
  /** Asks it; true when the window may close. */
  confirm: () => Promise<boolean>
  /** Whether what was agreed still holds: not once something was done after it. */
  holds: () => boolean
  failed: (error: unknown) => void
  tell: (answer: WindowAsk) => void
}) {
  let open = false
  return async (): Promise<void> => {
    if (!open && !app.asks()) {
      await app.release()
      // Something may have been done meanwhile, and again while the last things were saved.
      if (!app.asks()) await app.settle()
      if (!app.asks()) {
        app.tell({ ask: 'leave' })
        return
      }
    }
    app.tell({ ask: 'wait' })
    if (open) return
    open = true
    try {
      let agreed: boolean
      do {
        agreed = await app.confirm()
        if (agreed) await app.settle()
        // The page goes on working while the last things are saved.
      } while (agreed && !app.holds())
      app.tell({ ask: agreed ? 'leave' : 'stay' })
    } catch (error) {
      app.tell({ ask: 'stay' })
      app.failed(error)
    } finally {
      open = false
    }
  }
}
