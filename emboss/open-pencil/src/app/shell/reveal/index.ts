import { nextTick } from 'vue'

import { resolveEditorProfile } from '@open-pencil/core'
import { anySignal, SECOND_MS, sleep } from '@open-pencil/std/timing'

import { propertiesTab, type PropertiesTab } from '@/app/ai/chat/panel'
import { isVersionHistoryOpen } from '@/app/document/versions'
import { getActiveEditorStoreOrNull, type EditorStore } from '@/app/editor/active-store'
import { showSectionOnce } from '@/app/editor/simple'
import { animationsEnabled } from '@/app/shell/motion'
import { SECTION_TABS } from '@/components/ui/panel/sections'

import { findPlace, focusTarget, type RevealPlace } from './find'

export { focusTarget, isShown, shownPlace, type RevealPlace } from './find'
export { SECTION_TABS, type SectionName } from '@/components/ui/panel/sections'

/**
 * Where to lead a person: a section of the properties panel by its `data-section` name, a control
 * by its `data-test-id`, or a control within a section, which is the surest of the three. `tab`
 * names the panel's tab for a control outside any section; a section knows its own.
 */
export type RevealTarget = { tab?: PropertiesTab } & (
  | (RevealPlace & Required<Pick<RevealPlace, 'section'>>)
  | (RevealPlace & Required<Pick<RevealPlace, 'testId'>>)
)

/** How long the ring stays around what was revealed. */
export const RING_MS = 2 * SECOND_MS
/** How long a tab or section may take to appear before there is nothing to reveal. */
const APPEAR_MS = SECOND_MS
const APPEAR_CHECK_MS = 40

/** The reveal under way; a newer one ends it, with its ring. */
let current: AbortController | null = null

/** Brings the properties panel's tab forward from whatever covers it. */
function showTab(store: EditorStore, tab: PropertiesTab): void {
  // The Comment tool shows comments in place of the tabs, and the Frame tool its presets.
  const { activeTool } = store.state
  if (activeTool === 'COMMENT' || (tab === 'design' && activeTool === 'FRAME')) {
    store.setTool('SELECT')
  }
  if (resolveEditorProfile(store.state).inspecting) store.toggleInspect()
  propertiesTab.value = tab
}

/** Waits for the place to show; a control its section does not hold leaves the section itself. */
async function appear(place: RevealPlace, signal: AbortSignal): Promise<HTMLElement | null> {
  const deadline = performance.now() + APPEAR_MS
  for (;;) {
    await nextTick()
    if (signal.aborted) return null
    const element = findPlace(place)
    if (element) return element
    if (performance.now() > deadline) {
      return place.section ? findPlace({ section: place.section }) : null
    }
    await sleep(APPEAR_CHECK_MS)
  }
}

async function ring(element: HTMLElement, signal: AbortSignal): Promise<void> {
  const remove = () => element.removeAttribute('data-revealed')
  element.setAttribute('data-revealed', '')
  signal.addEventListener('abort', remove, { once: true })
  await sleep(RING_MS)
  if (!signal.aborted) remove()
}

/**
 * Leads the person to a place in the editor: brings hidden panels back, picks the panel's tab,
 * opens the section, scrolls to it, draws a ring around it for a moment, and focuses its control.
 * False when the place is not there, as Typography is not without a text layer selected, or while
 * version history has the panel, which only the person closes.
 *
 * Close a menu or dialog first: closing one gives the focus back to what opened it.
 *
 * `quiet` only brings the place into view, for the tour, which draws its own ring and leaves the
 * focus with the person: no ring, no focus, and in the simple editor no more of a section than it
 * shows anyway. Aborting `signal` calls it off while the place has yet to appear.
 */
export async function reveal(
  target: RevealTarget,
  { quiet = false, signal: called }: { quiet?: boolean; signal?: AbortSignal } = {}
): Promise<boolean> {
  current?.abort()
  const run = new AbortController()
  current = run
  const signal = anySignal([run.signal, called])

  const store = getActiveEditorStoreOrNull()
  const tab = target.tab ?? (target.section && SECTION_TABS[target.section])
  if (store) {
    if (tab && isVersionHistoryOpen(store)) return false
    if (resolveEditorProfile(store.state).panels) store.state.showUI = true
    if (tab) showTab(store, tab)
    // The simple editor may leave the section out.
    if (target.section && !quiet) showSectionOnce(target.section, store)
  }

  const element = await appear(target, signal)
  if (!element) return false
  element.scrollIntoView({
    block: 'center',
    behavior: animationsEnabled.value ? 'smooth' : 'instant'
  })
  if (quiet) return true
  void ring(element, signal)
  focusTarget(element)?.focus({ preventScroll: true })
  return true
}
