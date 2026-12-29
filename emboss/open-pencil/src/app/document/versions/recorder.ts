import { watch } from 'vue'

import { MINUTE_MS, SECOND_MS } from '@open-pencil/std/timing'

import type { VersionReason } from './types'

export type VersionTiming = {
  /** The least time between two automatic versions of a document. */
  interval: number
  /** How long editing pauses before one is made, so it never lands inside an edit. */
  quiet: number
  /** How long after `interval` editing without a pause goes on before one is made anyway. */
  overdue: number
}

export const VERSION_TIMING: VersionTiming = {
  interval: 10 * MINUTE_MS,
  quiet: 5 * SECOND_MS,
  overdue: 2 * MINUTE_MS
}

interface VersionRecorderOptions {
  /** When the document was last edited here; null before it is, and once it is replaced. */
  editedAt: () => number | null
  isEnabled: () => boolean
  /** Hears the document replaced by another or by an earlier version of itself. */
  onReplaced: (replaced: () => void) => () => void
  /** The document as it is now. */
  capture: () => Promise<Uint8Array>
  /** The file the document was opened from, as it was; null for one not read from a file. */
  captureOpened: () => Promise<Uint8Array | null>
  /** When the document's newest version was made, in this session or before; null for none. */
  latestAt: () => Promise<number | null>
  keep: (bytes: Uint8Array, reason: VersionReason) => Promise<void>
  /** Called with the error of a version that could not be kept, and with null once one is. */
  onResult?: (error: unknown) => void
  timing?: VersionTiming
  now?: () => number
}

export interface VersionRecorder {
  /** Settles once the versions being made are kept or have failed. */
  settled(): Promise<void>
  dispose(): void
}

/**
 * Makes a document's automatic versions: the opened file, as it was before the first edit, and
 * the document every `interval` it is edited in. An unedited document makes none. Nobody waits on
 * them, so a failure is reported and tried again after another interval; it never reaches an edit
 * or a save.
 */
export function createVersionRecorder({
  editedAt,
  isEnabled,
  onReplaced,
  capture,
  captureOpened,
  latestAt,
  keep,
  onResult,
  timing = VERSION_TIMING,
  now = Date.now
}: VersionRecorderOptions): VersionRecorder {
  let disposed = false
  /** Counts the documents shown, so work for one replaced meanwhile is dropped. */
  let shown = 0
  /** Whether the opened file was considered for a version since the document was opened. */
  let openedKept = false
  /** When the wait for the next version began: the last one, or the first edit without one. */
  let since: number | null = null
  let timer: ReturnType<typeof setTimeout> | undefined
  let work: Promise<void> = Promise.resolve()

  function inTurn(make: () => Promise<void>, failed?: () => void): void {
    const generation = shown
    const before = work
    const run = async () => {
      await before
      if (disposed || generation !== shown || !isEnabled()) return
      try {
        await make()
      } catch (error) {
        if (disposed || generation !== shown) return
        console.warn('[Versions] Could not keep an automatic version:', error)
        onResult?.(error)
        failed?.()
      }
    }
    work = run()
  }

  function keepOpened(): void {
    if (openedKept) return
    openedKept = true
    inTurn(async () => {
      const latest = await latestAt()
      // Reopened soon after its last version, the file is that version or close to it.
      if (latest !== null && now() - latest < timing.interval) return
      const bytes = await captureOpened()
      if (!bytes) return
      await keep(bytes, 'opened')
      onResult?.(null)
    })
  }

  function keepCurrent(): void {
    since = now()
    inTurn(async () => {
      const generation = shown
      const bytes = await capture()
      if (disposed || generation !== shown) return
      await keep(bytes, 'edited')
      onResult?.(null)
      // A failed version is tried again after another interval, whether or not editing goes on.
    }, schedule)
  }

  /** Waits for the next version's time; each firing looks again, so edits set no timers. */
  function schedule(): void {
    if (disposed || timer !== undefined || since === null) return
    const start = since
    const edited = editedAt() ?? start
    const due = Math.max(start + timing.interval, edited + timing.quiet)
    const latest = start + timing.interval + timing.overdue
    timer = setTimeout(
      () => {
        timer = undefined
        const last = editedAt()
        if (disposed || since === null || last === null) return
        const quiet = now() - last >= timing.quiet
        if (now() - since < timing.interval || !(quiet || now() >= latest)) schedule()
        else keepCurrent()
      },
      Math.max(0, Math.min(due, latest) - now())
    )
  }

  const stopEdits = watch(
    editedAt,
    (edited) => {
      if (edited === null || !isEnabled()) return
      since ??= edited
      keepOpened()
      schedule()
    },
    { flush: 'sync' }
  )
  const stopReplaced = onReplaced(() => {
    shown++
    openedKept = false
    since = null
    clearTimeout(timer)
    timer = undefined
  })

  return {
    settled: () => work,
    dispose() {
      disposed = true
      clearTimeout(timer)
      stopEdits()
      stopReplaced()
    }
  }
}
