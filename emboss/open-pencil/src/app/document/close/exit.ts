import { exit } from '@tauri-apps/plugin-process'

import { withDeadline } from '@open-pencil/std/timing'

import { guestsOn } from '@/app/collab/hosting/boards'
import { commitFocusedField } from '@/app/shell/commit-field'
import { announceReload } from '@/app/shell/reload'
import { documentStores, losesEdits, prepareForClose } from '@/app/tabs'

const isSame = (now: readonly unknown[], then: readonly unknown[]): boolean =>
  now.length === then.length && now.every((part, i) => part === then[i])

/** Shared approval so the window close handler and the Quit item cannot prompt twice. */
export function createExitApproval(
  confirmDocuments: () => Promise<boolean>,
  losesSomething: () => boolean,
  /** Tells apart what the open documents hold from one moment to the next. */
  state: () => readonly unknown[]
) {
  let approved = false
  let agreedTo: readonly unknown[] = []
  let confirmation: Promise<boolean> | null = null

  return {
    isApproved: () => approved,
    /** Whether nothing was done since the approval; else it is void, and leaving asks anew. */
    holds: (): boolean => {
      if (approved && losesSomething() && !isSame(state(), agreedTo)) {
        approved = false
      }
      return approved
    },
    asksBeforeLeaving: () => !approved && losesSomething(),
    confirm: async (): Promise<boolean> => {
      if (approved) return true
      confirmation ??= confirmDocuments()
        .then((agreed) => {
          if (agreed) {
            approved = true
            agreedTo = state()
          }
          return agreed
        })
        .finally(() => {
          confirmation = null
        })
      return confirmation
    }
  }
}

/** Whether leaving would lose edits, or cut off people on a board hosted here. */
const approval = createExitApproval(
  prepareForClose,
  () => documentStores().some(losesEdits) || guestsOn(documentStores()) > 0,
  () => documentStores().flatMap((document) => [document, document.documentRevision()])
)

/** True once every open document agreed to close, so later requests skip the prompt. */
export function isExitApproved(): boolean {
  return approval.isApproved()
}

/**
 * True when leaving the page asks first, so the user can still choose to stay. A value typed and not
 * entered yet counts: its field, which keeps the focus when the window is closed, commits it first.
 */
export function pageAsksBeforeLeaving(): boolean {
  commitFocusedField()
  return approval.asksBeforeLeaving()
}

/** Whether the documents are still as they were when closing was agreed to. */
export function isExitStillApproved(): boolean {
  commitFocusedField()
  return approval.holds()
}

export function confirmAppExit(): Promise<boolean> {
  return approval.confirm()
}

/** How long a window that has nothing to ask waits for copies nobody needs to go. */
const RELEASE_MS = 1000

/**
 * How long a window that closes waits for what is saved last. With `RELEASE_MS` before it, this
 * stays under the time after which the window takes the page for stuck.
 */
const LAST_SAVES_MS = 2500

/**
 * Stops what is still under way, such as a chat's reply, and saves it before the window goes, as
 * before a reload the app announces: what the page only starts to write as it goes comes too late.
 */
export async function finishLastSaves(): Promise<void> {
  try {
    await withDeadline(LAST_SAVES_MS, () => announceReload({ asks: false }))
  } catch (error) {
    console.warn('[Close] Not everything was saved before the window went:', error)
  }
}

/** A document, as far as the copy it has while a picture is open goes. */
interface PaintedDocument {
  pictures: { session: unknown; hasUnsaved: boolean; discard(): Promise<void> }
  hasUnsavedChanges(): boolean
  persistRecoveryNow(): Promise<void>
}

/**
 * Closes the open pictures of saved documents before the window goes. The recovery copy each has
 * while it is painted on goes too, which Home would offer at the next start though nothing in it is
 * new. In any doubt it stays, as does a copy that is there for another reason.
 */
export async function releaseSavedPictures(
  documents: readonly PaintedDocument[] = documentStores()
): Promise<void> {
  const saved = documents.filter(
    (document) =>
      document.pictures.session !== null &&
      !document.pictures.hasUnsaved &&
      !document.hasUnsavedChanges()
  )
  if (saved.length === 0) return
  try {
    await withDeadline(RELEASE_MS, () =>
      Promise.all(
        saved.map(async (document) => {
          await document.pictures.discard()
          // Waits until the copy is gone, and writes one of anything done meanwhile.
          await document.persistRecoveryNow()
        })
      )
    )
  } catch (error) {
    console.warn('[Recovery] The copy of a saved document may be left:', error)
  }
}

/** Shared by the native Quit item and the platform exit request. */
export async function requestAppExit(): Promise<void> {
  if (!(await confirmAppExit())) return
  await exit(0)
}
