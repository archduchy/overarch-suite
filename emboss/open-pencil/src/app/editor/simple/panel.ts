import { tryOnScopeDispose } from '@vueuse/core'
import { computed, type ComputedRef } from 'vue'

import type { BindingState } from '@open-pencil/vue/controls/binding-provider'
import { useSceneComputed } from '@open-pencil/vue/internal/scene-computed'

import { useEditorStore, type EditorStore } from '@/app/editor/active-store'
import type { SectionName } from '@/components/ui/panel/sections'

import { FILE_SECTIONS, hasSection, LAYER_SECTION_NAMES } from './sections'
import { isShownOnce } from './shown-once'
import { showsSimple, useSimpleMode } from './switch'

/**
 * Remembers what has been in use since the selection last changed. A control the simple panel
 * shows because it holds something stays until then, so it does not slip away under the pointer
 * when a drag passes the value it started without, or the last effect is removed.
 */
export function createInUse(store: EditorStore) {
  let selection: string | null = null
  const seen = new Set<string>()
  // Also when it comes back to the same layers before a control was asked about in between.
  tryOnScopeDispose(store.onEditorEvent('selection:changed', () => seen.clear()))
  return (key: string, inUse: boolean): boolean => {
    const current = [store.state.currentPageId, ...store.state.selectedIds].join(',')
    if (current !== selection) {
      selection = current
      seen.clear()
    }
    if (inUse) seen.add(key)
    return seen.has(key)
  }
}

/**
 * Which of the design panel's sections show. The full editor shows all of them; the simple one
 * leaves out those the selected layers have nothing in, until something asks for one by name.
 */
export function useShownSections(): (name: SectionName) => boolean {
  const store = useEditorStore()
  const inUse = createInUse(store)
  const left = useSceneComputed((): ReadonlySet<SectionName> => {
    if (!showsSimple(store.state)) return new Set()
    const nodes = store.getSelectedNodes()
    return new Set<SectionName>([
      ...FILE_SECTIONS,
      ...LAYER_SECTION_NAMES.filter((name) => !inUse(name, hasSection(name, nodes, store.graph)))
    ])
  })
  return (name) => !left.value.has(name) || isShownOnce(name, store)
}

export interface SimpleSection {
  /** Whether the simple editor shows, which has plainer names for a section's fields. */
  simple: ComputedRef<boolean>
  /** Whether the section shows its short form; not while it was asked for by name. */
  short: ComputedRef<boolean>
  /** Whether a control beyond the short form shows: always in full, else while it holds something. */
  extra: (key: string, inUse: boolean) => boolean
}

/** How much of itself a section of the design panel shows. */
export function useSimpleSection(name: SectionName): SimpleSection {
  const store = useEditorStore()
  const simple = useSimpleMode()
  const wasInUse = createInUse(store)
  const short = computed(() => simple.value && !isShownOnce(name, store))
  return { simple, short, extra: (key, inUse) => !short.value || wasInUse(key, inUse) }
}

/**
 * Whether a field has the button that links a variable to it. The simple editor shows it only on
 * a field that is linked, and until the selection changes once it no longer is.
 */
export function useVariableButton(): (state: BindingState) => boolean {
  const store = useEditorStore()
  const simple = useSimpleMode()
  const wasInUse = createInUse(store)
  return (state) => !simple.value || wasInUse('variable', state !== 'unbound')
}
