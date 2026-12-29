import { shallowReactive } from 'vue'

import {
  behindStandIn,
  getActiveEditorStoreOrNull,
  type EditorStore
} from '@/app/editor/active-store'
import type { SectionName } from '@/components/ui/panel/sections'

/** The sections each document shows in full until its selection changes, though simple. */
const shown = new WeakMap<object, Set<SectionName>>()

function shownIn(store: EditorStore): Set<SectionName> {
  const own = behindStandIn(store)
  const known = shown.get(own)
  if (known) return known
  const sections = shallowReactive(new Set<SectionName>())
  shown.set(own, sections)
  const forget = () => sections.clear()
  store.onEditorEvent('selection:changed', forget)
  store.onEditorEvent('page:changed', forget)
  store.onEditorEvent('graph:replaced', forget)
  return sections
}

/**
 * Shows a section the simple editor leaves out, with every control it has, until the selection or
 * the page changes. For whatever leads a person to a control: `reveal`, the search, the tour. In
 * the full editor every section shows anyway, so this changes nothing there.
 */
export function showSectionOnce(
  name: SectionName,
  store: EditorStore | null = getActiveEditorStoreOrNull()
): void {
  if (store) shownIn(store).add(name)
}

/** Whether a section was asked for since the selection last changed. */
export function isShownOnce(name: SectionName, store: EditorStore): boolean {
  return shownIn(store).has(name)
}
