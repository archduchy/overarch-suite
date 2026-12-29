import { computed, type ComputedRef } from 'vue'

import type { EditorProfileInputs } from '@open-pencil/core'

import { propertiesTab } from '@/app/ai/chat/panel'
import { useEditorStore } from '@/app/editor/active-store'
import { appPreferences, updateEditorMode } from '@/app/settings/preferences/store'

import { switchKeepingFocus } from './focus'
import type { EditorMode } from './mode'

type DocumentInputs = Pick<EditorProfileInputs, 'documentKind' | 'hostRestrictions'>

/**
 * Whether a document has anything for the simple editor to hide. A whiteboard is short already,
 * and a document opened only to look at shows values, not controls, so both stay as they are.
 */
export function canSimplify(state: DocumentInputs): boolean {
  return state.documentKind !== 'board' && !state.hostRestrictions.readOnly
}

/** Whether the simple editor shows this document. It only hides controls; every edit still works. */
export function showsSimple(state: DocumentInputs): boolean {
  return appPreferences.value.editor.mode === 'simple' && canSimplify(state)
}

/**
 * Switches between the simple and the full editor. Nothing of the document changes: no layer, no
 * undo step, no unsaved mark. The simple editor has no tabs, so it opens on the design controls.
 */
export function setEditorMode(mode: EditorMode): void {
  if (appPreferences.value.editor.mode === mode) return
  void switchKeepingFocus(mode, () => {
    if (mode === 'simple') propertiesTab.value = 'design'
    updateEditorMode(mode)
  })
}

export function toggleEditorMode(): void {
  setEditorMode(appPreferences.value.editor.mode === 'simple' ? 'full' : 'simple')
}

/** Whether the simple editor shows the document of the tab this component belongs to. */
export function useSimpleMode(): ComputedRef<boolean> {
  const store = useEditorStore()
  // The mode first: a control outside any document, such as in a story, has no state to read.
  return computed(() => appPreferences.value.editor.mode === 'simple' && showsSimple(store.state))
}
