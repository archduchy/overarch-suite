import { watch, type WatchHandle } from 'vue'

import {
  AGENT_COPY_TIMING,
  RECOVERY_COPY_TIMING,
  recoveryCopyDelay,
  recoveryCopySpacingLeft,
  type RecoveryCopyCost,
  type RecoveryCopyTiming
} from '@/app/document/recovery/schedule'
import { recoverySessionId } from '@/app/document/recovery/session'
import { getRecoveryStore } from '@/app/document/recovery/store'
import type { RecoverySource, RecoveryStore } from '@/app/document/recovery/types'
import { recoveryVersionsId } from '@/app/document/recovery/versions'
import { createCanvasId } from '@/app/storage/id'

/** How long a copy that is due waits for a picture still being worked out, in milliseconds. */
const UNFINISHED_WAIT = 10_000

export interface DocumentRecoveryOptions {
  state: { documentName: string }
  /** The document's content revision; rendering and layout do not advance it. */
  version: () => number
  /**
   * Counts layout's own changes, such as text measured again once its fonts arrive. A copy made
   * before them is made again, so a reopened copy shows the sizes the document has.
   */
  layoutVersion?: () => number
  buildFigFile: () => Promise<Uint8Array> | Uint8Array
  /** The copy's Home card cover, drawn with the document as `buildFigFile` writes it. */
  buildCover?: () => Uint8Array | null
  /** Has what the cover is drawn from ready before, so drawing it does not hold up the window. */
  prepareCover?: () => Promise<void>
  /**
   * Whether autosave writes the document's edits to its own source, which then keeps them; a file
   * saved only by hand still needs a recovery copy of what is unsaved.
   */
  autosaves: () => boolean
  /** The file the document is saved to, which a restored copy goes back to; null when none. */
  source?: () => RecoverySource | null
  /** Whether others can join the document by its link, which its copy remembers. */
  hosted?: () => boolean
  isEnabled?: () => boolean
  /**
   * Whether a copy stays after a save, made anew, as while a picture is painted on: the journal of
   * the strokes that follow only helps beside a copy of the document.
   */
  keepsCopy?: () => boolean
  /**
   * Whether everything the document shows is worked out, or is within `limit` milliseconds. A copy
   * that is due waits for that. The one before stays when it takes longer, and is made anew later.
   */
  finished?: (limit: number) => Promise<boolean>
  store?: RecoveryStore
  recoveryId?: string
  /** When copies of edits are written; tests shorten it. */
  timing?: RecoveryCopyTiming
  /** The same for `keepSoon`. */
  soonTiming?: RecoveryCopyTiming
  /** The clock copies are timed by, in milliseconds; tests control it. */
  now?: () => number
}

export interface DocumentRecoveryController {
  getRecoveryId(): string
  adoptRecoverySnapshot(id: string): Promise<void>
  persistNow(): Promise<void>
  /** Has edits no copy holds yet copied within a second, as far as the document's size allows. */
  keepSoon(): void
  /** Has a new document copied at once, before its first edit, unless recovery is off. */
  keepNew(): void
  /**
   * Writes a copy of the document as it is, whether or not it has edits, autosaves, or recovery is
   * on, for the page that opens it next. The copy names the document's file, if it has one.
   */
  keepCopy(): Promise<void>
  /** Has a copy as `keepCopy` does, behind the work, unless recovery is off. */
  keepCopyForPainting(): void
  /** Painting ended: a copy that was only there for it goes, unless edits need it. */
  releaseCopy(): void
  markProtectedVersion(version: number): Promise<void>
  discardRecovery(): Promise<void>
  disposeRecovery(): void
}

export function createDocumentRecovery({
  state,
  version: currentVersion,
  layoutVersion: currentLayout = () => 0,
  buildFigFile,
  buildCover,
  prepareCover,
  autosaves,
  source = () => null,
  hosted = () => false,
  isEnabled = () => true,
  keepsCopy = () => false,
  finished = async () => true,
  store = getRecoveryStore(),
  recoveryId = createCanvasId(),
  timing = RECOVERY_COPY_TIMING,
  soonTiming = AGENT_COPY_TIMING,
  now: clock = () => performance.now()
}: DocumentRecoveryOptions): DocumentRecoveryController {
  let id = recoveryId
  let protectedVersion = currentVersion()
  let persistedVersion: number | null = null
  /** The layout the last copy was made with. */
  let copiedLayout = currentLayout()
  /** Whether the document was hosted when the last copy was made. */
  let copiedHosted = hosted()
  let requestedVersion = protectedVersion
  let lifecycleGeneration = 0
  let writing: Promise<void> | null = null
  let cleanup: Promise<void> = Promise.resolve()
  let disposed = false
  let lastCopy: RecoveryCopyCost | null = null
  /** When the oldest edit no copy holds yet was made. */
  let pendingSince: number | null = null
  /** When `keepSoon` was first asked for one of them. */
  let hurriedSince: number | null = null
  /** Whether a copy is wanted though nothing was edited. */
  let wanted = false
  /** Whether the copy is only there because a picture is open: it holds nothing unsaved. */
  let onlyForPainting = false
  /** The last copy made outright, by `keepCopy` or for painting. */
  let copying: Promise<void> = Promise.resolve()
  let copyTimer: ReturnType<typeof setTimeout> | undefined

  /** A copy without a cover still keeps the work, so a failed drawing never stops the write. */
  function drawCover(): Uint8Array | null {
    try {
      return buildCover?.() ?? null
    } catch (error) {
      console.warn('[Recovery] Could not draw the cover:', error)
      return null
    }
  }

  /**
   * Whether the copy was made before something no edit counts changed what it holds: its layout,
   * or whether the document is hosted. A document saved elsewhere, or with no edits, has no copy
   * to keep current.
   */
  function copyOutdated(): boolean {
    if (persistedVersion === null) return false
    return copiedLayout !== currentLayout() || copiedHosted !== hosted()
  }

  /** Whether the edits asked for are kept, by a save or a copy, and the copy is current. */
  function upToDate(): boolean {
    return requestedVersion === protectedVersion && !copyOutdated() && !wanted
  }

  function writeSnapshot(isHosted: boolean, figBytes: Uint8Array, cover: Uint8Array | null) {
    return store.write({
      id,
      sessionId: recoverySessionId,
      documentName: state.documentName,
      source: source(),
      versionsId: recoveryVersionsId(id),
      hosted: isHosted,
      figBytes,
      cover
    })
  }

  async function runWrites(generation: number): Promise<void> {
    const mayWrite = () =>
      !disposed && generation === lifecycleGeneration && isEnabled() && !autosaves()
    if (!mayWrite() || upToDate()) return
    if (prepareCover) {
      await prepareCover()
      if (!mayWrite()) return
    }
    const version = requestedVersion
    const layout = currentLayout()
    const isHosted = hosted()
    const isFirst = wanted
    wanted = false
    const started = clock()
    const cover = drawCover()
    const bytes = await buildFigFile()
    if (generation !== lifecycleGeneration || autosaves() || !isEnabled()) return
    await writeSnapshot(isHosted, bytes, cover)
    // The first copy, of a document just made, says nothing of what later ones cost.
    if (!isFirst) lastCopy = { started, duration: clock() - started }
    persistedVersion = version
    onlyForPainting = false
    copiedLayout = layout
    copiedHosted = isHosted
    if (generation !== lifecycleGeneration) return
    protectedVersion = version
    if (requestedVersion !== version) await runWrites(generation)
  }

  async function writeCopy(): Promise<void> {
    await cleanup
    if (disposed || autosaves() || !isEnabled()) return
    requestedVersion = currentVersion()
    if (upToDate()) return
    if (!writing) {
      const generation = lifecycleGeneration
      writing = runWrites(generation).finally(() => {
        writing = null
      })
    }
    await writing
  }

  async function persistNow(): Promise<void> {
    const generation = lifecycleGeneration
    await writeCopy()
    // A copy asked for now holds the layout as it is once the copy under way ends, unless a save
    // or a discard has begun since, which a new copy would outlive.
    if (generation === lifecycleGeneration && copyOutdated()) await writeCopy()
  }

  const writeInBackground = () =>
    void writeCopy().catch((error) => console.warn('[Recovery] Snapshot failed:', error))

  /** Writes a copy of the edits once they are due, by `recoveryCopyDelay`. */
  function scheduleCopy() {
    if (disposed) return
    const now = clock()
    pendingSince ??= now
    clearTimeout(copyTimer)
    const delay =
      hurriedSince === null
        ? recoveryCopyDelay(now, pendingSince, lastCopy, timing)
        : recoveryCopyDelay(now, hurriedSince, lastCopy, soonTiming)
    copyTimer = setTimeout(writeDueCopy, delay)
  }

  function writeDueCopy() {
    // A copy still being written is timed once it ends, and the next waits as long as it costs.
    if (writing) {
      void writing.then(scheduleCopy, scheduleCopy)
      return
    }
    // A copy that ended after this one was set up may still keep it waiting; the pause in
    // editing it waited for is over, so only that is left.
    const used = hurriedSince === null ? timing : soonTiming
    const left = recoveryCopySpacingLeft(clock(), lastCopy, used)
    if (left > 0) {
      copyTimer = setTimeout(writeDueCopy, left)
      return
    }
    pendingSince = null
    hurriedSince = null
    void writeOnceFinished()
  }

  async function writeOnceFinished() {
    // Without a copy, a late one is better than none.
    if (persistedVersion !== null && !(await finished(UNFINISHED_WAIT))) scheduleCopy()
    else writeInBackground()
  }

  const stopVersionWatch: WatchHandle = watch(currentVersion, scheduleCopy)
  // Layout that changes once a copy is made, or while it is written, gets a copy when one is due,
  // and so does a document that starts or stops being hosted.
  const stopLayoutWatch: WatchHandle = watch([currentLayout, hosted], () => {
    if (persistedVersion !== null || writing) scheduleCopy()
  })

  // Edits autosave had not written yet stay unsaved once it stops, so they get a copy now rather
  // than at the next edit.
  const stopAutosaveWatch: WatchHandle = watch(autosaves, (autosaving) => {
    if (autosaving) return
    void persistNow().catch((error) => console.warn('[Recovery] Snapshot failed:', error))
  })

  const stopEnabledWatch: WatchHandle = watch(
    isEnabled,
    (enabled) => {
      if (enabled) {
        protectedVersion = currentVersion()
        requestedVersion = currentVersion()
        return
      }
      const snapshotId = id
      requestedVersion = currentVersion()
      protectedVersion = currentVersion()
      const writeEnded = invalidateActiveWrite()
      const cleanupGeneration = lifecycleGeneration
      cleanup = writeEnded
        .then(async () => {
          await store.remove(snapshotId)
          if (cleanupGeneration === lifecycleGeneration) persistedVersion = null
          return undefined
        })
        .catch((error) => console.warn('[Recovery] Failed to disable recovery:', error))
    },
    { flush: 'sync' }
  )

  /**
   * Makes the copy being written obsolete and waits for it to end. Its failure is left to whoever
   * asked for that copy, so it never stops the removal that follows.
   */
  async function invalidateActiveWrite(): Promise<void> {
    lifecycleGeneration++
    await Promise.all([writing?.catch(() => undefined), cleanup, copying])
  }

  /** Copies one after the other; a discard waits for the one under way, so it takes that too. */
  function keepCopy(forPainting = false): Promise<void> {
    const made = makeCopy(forPainting)
    copying = made.catch(() => undefined)
    return made
  }

  async function makeCopy(forPainting: boolean): Promise<void> {
    // One that is there or on its way has a reason of its own.
    const isWanted = writing !== null || wanted
    await invalidateActiveWrite()
    if (!forPainting) onlyForPainting = false
    else if (persistedVersion === null && !isWanted) onlyForPainting = true
    if (prepareCover) await prepareCover()
    const version = currentVersion()
    if (persistedVersion === version && !copyOutdated()) return
    const cover = drawCover()
    await writeSnapshot(hosted(), await buildFigFile(), cover)
    persistedVersion = version
    copiedLayout = currentLayout()
    copiedHosted = hosted()
  }

  async function removeIdleCopy(): Promise<void> {
    await copying
    if (!onlyForPainting || currentVersion() !== protectedVersion) return
    onlyForPainting = false
    persistedVersion = null
    await store.remove(id)
  }

  return {
    getRecoveryId: () => id,
    async adoptRecoverySnapshot(nextId) {
      const previousId = id
      await invalidateActiveWrite()
      id = nextId
      onlyForPainting = false
      // The adopted snapshot holds the document as it is now.
      const version = currentVersion()
      protectedVersion = version
      persistedVersion = version
      requestedVersion = version
      copiedLayout = currentLayout()
      disposed = false
      if (previousId !== nextId) await store.remove(previousId)
    },
    persistNow,
    keepSoon() {
      if (disposed || currentVersion() === (writing ? requestedVersion : protectedVersion)) return
      hurriedSince ??= clock()
      scheduleCopy()
    },
    keepNew() {
      wanted = true
      writeInBackground()
    },
    keepCopy: () => keepCopy(),
    keepCopyForPainting() {
      if (disposed || !isEnabled()) return
      void keepCopy(true).catch((error) => console.warn('[Recovery] Snapshot failed:', error))
    },
    releaseCopy() {
      // A picture opened meanwhile gets its copy after this.
      cleanup = Promise.all([cleanup, removeIdleCopy()]).then(
        () => undefined,
        (error) => console.warn('[Recovery] Failed to remove a copy:', error)
      )
    },
    async markProtectedVersion(version) {
      await invalidateActiveWrite()
      wanted = false
      protectedVersion = version
      requestedVersion = currentVersion()
      if (keepsCopy() && isEnabled() && !disposed) {
        onlyForPainting = true
        await keepCopy(true)
      } else if (persistedVersion == null || persistedVersion <= version) {
        // Cleared first, so layout that changes during the removal does not write the copy back.
        persistedVersion = null
        await store.remove(id)
      }
    },
    async discardRecovery() {
      await invalidateActiveWrite()
      wanted = false
      protectedVersion = currentVersion()
      persistedVersion = null
      requestedVersion = currentVersion()
      await store.remove(id)
    },
    disposeRecovery() {
      disposed = true
      lifecycleGeneration++
      clearTimeout(copyTimer)
      stopVersionWatch()
      stopLayoutWatch()
      stopEnabledWatch()
      stopAutosaveWatch()
    }
  }
}
