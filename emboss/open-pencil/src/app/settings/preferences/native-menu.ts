import { invoke } from '@tauri-apps/api/core'
import { watch, type Ref } from 'vue'

import { resolveEditorProfile, type SnappingPreferences } from '@open-pencil/core'

import { isTauri } from '@/app/tauri/env'

export const DESIGN_ISSUES_MENU_ID = 'view-design-issues'
export const COMMENTS_MENU_ID = 'view-comments'
export const MINIMAP_MENU_ID = 'view-minimap'
export const SIMPLE_MODE_MENU_ID = 'simple-mode'
export const RULERS_MENU_ID = 'view-rulers'
export const PIXEL_GRID_MENU_ID = 'view-pixel-grid'
export const AUTOSAVE_MENU_ID = 'autosave'
export const SPELL_CHECK_MENU_ID = 'text.spell-check'

const SNAPPING_MENU_IDS = {
  geometry: 'snap-geometry',
  objects: 'snap-objects',
  pixelGrid: 'snap-pixel-grid'
} satisfies Record<keyof SnappingPreferences, string>

export async function syncNativeSnappingMenu(preferences: SnappingPreferences): Promise<void> {
  if (!isTauri()) return
  await Promise.all(
    Object.entries(SNAPPING_MENU_IDS).map(([preference, id]) =>
      invoke('set_native_menu_checked', {
        id,
        checked: preferences[preference as keyof SnappingPreferences]
      })
    )
  )
}

export async function syncNativeDesignIssuesMenu(showOnCanvas: boolean): Promise<void> {
  if (!isTauri()) return
  await invoke('set_native_menu_checked', { id: DESIGN_ISSUES_MENU_ID, checked: showOnCanvas })
}

/**
 * View → Rulers and View → Pixel Grid, which their keys and the zoom menu also toggle, and
 * File → Autosave, which a document's own state sets as it opens or pauses; on Linux those keys
 * never reach the native menu (`desktop/src/menu/mod.rs`), so it learns of them here.
 */
export async function syncNativeDocumentMenu(view: {
  rulers: boolean
  guides: boolean
  annotations: boolean
  inspecting: boolean
  pixelGrid: boolean
  outlines: boolean
  outlineHidden: boolean
  outlineBounds: boolean
  pixelPreview: number
  autosave: boolean
}): Promise<void> {
  if (!isTauri()) return
  await Promise.all([
    invoke('set_native_menu_checked', { id: RULERS_MENU_ID, checked: view.rulers }),
    invoke('set_native_menu_checked', { id: 'view.toggleGuides', checked: view.guides }),
    invoke('set_native_menu_checked', {
      id: 'view.toggleAnnotations',
      checked: view.annotations
    }),
    invoke('set_native_menu_checked', { id: 'view.toggleInspect', checked: view.inspecting }),
    invoke('set_native_menu_checked', { id: PIXEL_GRID_MENU_ID, checked: view.pixelGrid }),
    invoke('set_native_menu_checked', { id: AUTOSAVE_MENU_ID, checked: view.autosave }),
    ...Object.entries({
      'view.toggleOutlines': view.outlines,
      'view-outline-hidden': view.outlineHidden,
      'view-outline-bounds': view.outlineBounds,
      'view.togglePixelPreview': view.pixelPreview > 0,
      'view-pixel-preview-off': view.pixelPreview === 0,
      'view-pixel-preview-1x': view.pixelPreview === 1,
      'view-pixel-preview-2x': view.pixelPreview === 2
    }).map(([id, checked]) => invoke('set_native_menu_checked', { id, checked }))
  ])
}

/** What {@link followNativeDocumentMenu} reads of a document. */
interface DocumentMenuSource {
  state: Parameters<typeof resolveEditorProfile>[0] & {
    showRulers: boolean
    showGuides?: boolean
    showAnnotations?: boolean
    showPixelGrid?: boolean
    outlineView?: boolean
    outlineShowHidden?: boolean
    outlineShowBounds?: boolean
    pixelPreview?: number
    autosaveEnabled: boolean
  }
}

/**
 * Keeps View → Rulers, View → Pixel Grid and File → Autosave checked as the active document has
 * them, whatever set them and when another document becomes active. Each sync waits for the one
 * before it, so the menu ends on the latest state however its calls are answered.
 */
export function followNativeDocumentMenu(store: Ref<DocumentMenuSource | undefined>): () => void {
  let pending: Promise<void> = Promise.resolve()
  return watch(
    () => {
      const state = store.value?.state
      return state
        ? {
            rulers: state.showRulers,
            guides: state.showGuides !== false,
            annotations: state.showAnnotations !== false,
            inspecting: resolveEditorProfile(state).inspecting,
            pixelGrid: state.showPixelGrid !== false,
            outlines: state.outlineView === true,
            outlineHidden: state.outlineShowHidden === true,
            outlineBounds: state.outlineShowBounds === true,
            pixelPreview: state.pixelPreview ?? 0,
            autosave: state.autosaveEnabled
          }
        : null
    },
    (view) => {
      if (!view) return
      pending = pending
        .then(() => syncNativeDocumentMenu(view))
        .catch((error: unknown) => {
          console.error('[Menu] Failed to synchronize the native document menu:', error)
        })
    },
    { immediate: true, deep: true }
  )
}

/** View → Comments, which Shift+C and the comment menus also toggle. */
export async function syncNativeCommentsMenu(shown: boolean): Promise<void> {
  if (!isTauri()) return
  await invoke('set_native_menu_checked', { id: COMMENTS_MENU_ID, checked: shown })
}

/** View → Minimap, which the zoom menu also toggles. */
export async function syncNativeMinimapMenu(shown: boolean): Promise<void> {
  if (!isTauri()) return
  await invoke('set_native_menu_checked', { id: MINIMAP_MENU_ID, checked: shown })
}

/** View → Simple Mode, which Settings and the simple editor's own buttons also switch. */
export async function syncNativeSimpleModeMenu(simple: boolean): Promise<void> {
  if (!isTauri()) return
  await invoke('set_native_menu_checked', { id: SIMPLE_MODE_MENU_ID, checked: simple })
}

/** Text → Spell check. */
export async function syncNativeSpellCheckMenu(enabled: boolean): Promise<void> {
  if (!isTauri()) return
  await invoke('set_native_menu_checked', { id: SPELL_CHECK_MENU_ID, checked: enabled })
}
