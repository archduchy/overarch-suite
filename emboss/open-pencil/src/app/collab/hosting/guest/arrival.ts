import { watch } from 'vue'

import { formatInviteLink, type BoardInvite } from '@open-pencil/collab/hosting'

import { roomForStore } from '@/app/collab/rooms'
import { fitPageToViewport } from '@/app/document/io/browser'
import type { EditorStore } from '@/app/editor/active-store'
import { closeTab, getTabForStore, getTabsSnapshot } from '@/app/tabs'

/** A guest sees the whole page first, but a board with a few small layers at their own size. */
const ARRIVAL_FIT = { maxZoom: 1 }

/** Fits the first page the board shows, once; from then on the view is the person's own. */
export function fitOnArrival(store: EditorStore): void {
  const stop = store.onEditorEvent('page:changed', () => {
    stop()
    // At once, so no frame shows the page zoomed in, and again for a canvas with no size yet.
    store.zoomToFit(ARRIVAL_FIT)
    void store.canvasReady.then(() => fitPageToViewport(store, undefined, ARRIVAL_FIT))
  })
}

/** What a copy left behind by a visit was when the visit ended. */
interface LeftCopy {
  readonly link: string
  readonly editedAt: number | null
}

const leftCopies = new WeakMap<EditorStore, LeftCopy>()

/** Remembers the copy a visit left in its tab as one the host had everything of. */
export function rememberCopy(store: EditorStore, invite: BoardInvite): void {
  leftCopies.set(store, { link: formatInviteLink(invite), editedAt: store.editedHereAt() })
}

/** Whether the tab still holds that copy as it was left, neither edited nor saved to a file. */
function isUntouched(store: EditorStore, link: string): boolean {
  const copy = leftCopies.get(store)
  return copy?.link === link && copy.editedAt === store.editedHereAt() && store.hasUnsavedChanges()
}

/**
 * Once the board has arrived again, closes the tabs with copies of earlier visits by the same
 * link, so joining again does not pile them up. A copy the person worked on or saved stays.
 */
export function replaceEarlierCopies(store: EditorStore, invite: BoardInvite): void {
  const link = formatInviteLink(invite)
  const earlier = getTabsSnapshot()
    .map((tab) => tab.store)
    .filter((copy) => isUntouched(copy, link))
  if (earlier.length === 0) return
  const stop = watch(
    () => roomForStore(store)?.hasDocument.value,
    (arrived) => {
      if (arrived === undefined) stop()
      if (!arrived) return
      stop()
      for (const copy of earlier) {
        const tab = getTabForStore(copy)
        if (tab && isUntouched(copy, link)) void closeTab(tab.id, 'discard')
      }
    }
  )
}
