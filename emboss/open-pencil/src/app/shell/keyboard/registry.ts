import { createTextFormattingActions } from '@open-pencil/vue/canvas/text-edit'
import { physicalShortcut, type TextStep } from '@open-pencil/vue/editor/commands'
import { useEditorKeyboard, type EditorShortcut } from '@open-pencil/vue/editor/keyboard'

import { useComments } from '@/app/comments/use'
import { getActiveEditorStoreOrNull } from '@/app/editor/active-store'
import { TEXT_ALIGN_MENU_IDS, TEXT_ALIGNMENTS } from '@/app/editor/align-text'
import { copyLayersAsPNG } from '@/app/editor/canvas/menu/copy-png'
import { COPY_AS_PNG_SHORTCUT } from '@/app/editor/canvas/menu/registry'
import {
  pasteClipboardOverSelection,
  pasteClipboardToReplace
} from '@/app/editor/clipboard/paste/replace'
import {
  copySelectionProperties,
  pasteClipboardProperties
} from '@/app/editor/clipboard/properties'
import { openFindFromKey } from '@/app/editor/find/open'
import { pictureShortcuts, restsForPicture } from '@/app/editor/picture-mode/keys'
import { isPainting } from '@/app/editor/picture-mode/painting'
import { playPrototype, togglePrototypeTab } from '@/app/editor/prototype/open'
import { requestRenameSelection } from '@/app/editor/selection/rename-dialog'
import { createSelectedTextSteps, TEXT_STEP_MENU_IDS } from '@/app/editor/text-steps'
import { stopFollowingOnEscape } from '@/app/presence/registry'
import { openSettingsDialog } from '@/app/settings/dialog'
import { setSnappingPreference } from '@/app/settings/preferences/apply'
import type { KeyboardShortcutOptions } from '@/app/shell/keyboard/types'
import { ALIGN_ITEMS } from '@/app/shell/menu/align'
import { createSaveMenuActions } from '@/app/shell/menu/save-actions'
import { appMenuShortcut } from '@/app/shell/menu/shortcut'
import { leaveFullScreenOnEscape } from '@/app/shell/own-window/escape'
import { showsDocument } from '@/app/tabs'
import { tourShortcuts } from '@/app/tour/keys/shortcuts'

/**
 * The app's keys beside the editor's: files, tabs, panels, and app-wide toggles. Saving is global,
 * as in Figma: held back while text is edited or a field has focus, Mod+S would reach the browser,
 * which offers to save the page instead.
 */
export function appShortcuts(options: KeyboardShortcutOptions): EditorShortcut[] {
  const { store, actions } = options
  // The menus' save actions, which commit a field being typed in before writing the file.
  const saving = createSaveMenuActions()
  const menuKeys = (id: string) => {
    const shortcut = appMenuShortcut(id)
    if (!shortcut) throw new Error(`Menu item '${id}' has no shortcut`)
    return shortcut
  }
  // While characters are edited, the text's own input takes these keys.
  const textSteps = Object.entries(createSelectedTextSteps(store)).map(([step, run]) => {
    const id = TEXT_STEP_MENU_IDS[step as TextStep]
    return { id, keys: menuKeys(id), run }
  })
  // Figma's Alt+A and the rest, by key position since Option changes the character typed.
  const aligns = Object.entries(ALIGN_ITEMS).map(([id, [axis, align]]) => ({
    id,
    keys: physicalShortcut(menuKeys(id)),
    run: () => store.alignNodes([...store.state.selectedIds], axis, align)
  }))
  // Home and a New tab put the focus in their search, where the keys that open a document must still
  // run; a document's own fields keep them.
  const fromField = () => !showsDocument()
  const formatting = createTextFormattingActions(store)
  const textStyles = (
    [
      ['text.bold', formatting.toggleBold],
      ['text.italic', formatting.toggleItalic],
      ['text.underline', formatting.toggleUnderline],
      ['text.strikethrough', formatting.toggleStrikethrough]
    ] as const
  ).map(([id, toggle]) => ({
    id,
    keys: menuKeys(id),
    run: () => toggle(...store.selectedNodes.value.filter((node) => node.type === 'TEXT'))
  }))
  const textAligns = TEXT_ALIGNMENTS.map((alignment) => {
    const id = TEXT_ALIGN_MENU_IDS[alignment]
    return {
      id,
      keys: menuKeys(id),
      run: () =>
        formatting.setAlignment(
          alignment,
          ...store.selectedNodes.value.filter((node) => node.type === 'TEXT')
        )
    }
  })
  return [
    ...textSteps,
    ...textAligns,
    ...aligns,
    ...textStyles,
    {
      id: 'paste-to-replace',
      keys: menuKeys('paste-to-replace'),
      run: () => void pasteClipboardToReplace(store)
    },
    {
      id: 'copy-as-png',
      keys: COPY_AS_PNG_SHORTCUT,
      run: () => {
        const ids = [...store.state.selectedIds]
        if (ids.length > 0) void copyLayersAsPNG(store, ids)
      }
    },
    {
      id: 'copy-properties',
      keys: menuKeys('copy-properties'),
      run: () => void copySelectionProperties(store)
    },
    {
      id: 'paste-properties',
      keys: menuKeys('paste-properties'),
      run: () => void pasteClipboardProperties(store)
    },
    {
      id: 'paste-over-selection',
      keys: menuKeys('paste-over-selection'),
      run: () => void pasteClipboardOverSelection(store)
    },
    {
      id: 'export-selection-png',
      keys: menuKeys('export-selection'),
      run: () => actions.exportSelectionPNG()
    },
    {
      id: 'save-as',
      keys: menuKeys('save-as'),
      run: saving['save-as'],
      global: true
    },
    {
      id: 'save-version',
      keys: menuKeys('save-version'),
      run: saving['save-version']
    },
    {
      id: 'toggle-preview',
      keys: menuKeys('toggle-preview'),
      run: () => actions.togglePlay(),
      view: true
    },
    {
      id: 'play-prototype',
      keys: menuKeys('play-prototype'),
      run: () => playPrototype(store)
    },
    {
      id: 'toggle-prototype-tab',
      keys: menuKeys('toggle-prototype-tab'),
      run: () => togglePrototypeTab(store)
    },
    {
      id: 'toggle-rulers',
      keys: menuKeys('view-rulers'),
      run: () => {
        store.state.showRulers = !store.state.showRulers
        store.requestRepaint()
      }
    },
    {
      id: 'toggle-multiplayer-cursors',
      keys: menuKeys('view-multiplayer-cursors'),
      run: () => {
        store.state.showRemoteCursors = !store.state.showRemoteCursors
        store.requestRepaint()
      }
    },
    {
      id: 'toggle-pixel-grid-snap',
      keys: menuKeys('snap-pixel-grid'),
      run: () => setSnappingPreference('pixelGrid', !store.state.snappingPreferences.pixelGrid)
    },
    { id: 'toggle-ui', keys: menuKeys('toggle-ui'), run: actions.toggleUI },
    {
      id: 'split-right',
      keys: menuKeys('view-split-right'),
      run: () => {
        if (store.visiblePaneCount.value < store.panes.maxVisiblePanes)
          store.splitPane(store.activePaneId.value, 'horizontal')
      }
    },
    { id: 'toggle-ai', keys: menuKeys('toggle-ai'), run: actions.toggleAI },
    {
      id: 'toggle-comments',
      keys: menuKeys('view-comments'),
      run: () => useComments().toggleOnCanvas()
    },
    {
      id: 'open-settings',
      keys: menuKeys('settings'),
      run: () => openSettingsDialog(),
      global: true
    },
    { id: 'close-tab', keys: menuKeys('close'), run: options.closeActiveTab },
    { id: 'new-design', keys: menuKeys('new'), run: options.createTab, fromField },
    { id: 'new-tab', keys: menuKeys('new-tab'), run: options.openNewFileTab, fromField },
    {
      id: 'next-tab',
      keys: menuKeys('next-tab'),
      run: () => options.switchAdjacentTab(1),
      global: true
    },
    {
      id: 'previous-tab',
      keys: menuKeys('previous-tab'),
      run: () => options.switchAdjacentTab(-1),
      global: true
    },
    {
      id: 'find',
      keys: menuKeys('find'),
      run: () => openFindFromKey(store),
      global: true
    },
    {
      id: 'find-next',
      keys: menuKeys('find-next'),
      run: () => void store.find.step(1),
      global: true
    },
    {
      id: 'find-previous',
      keys: menuKeys('find-previous'),
      run: () => void store.find.step(-1),
      global: true
    },
    {
      id: 'rename-selection',
      keys: menuKeys('selection.rename'),
      run: () => requestRenameSelection(store)
    },
    {
      id: 'save',
      keys: menuKeys('save'),
      run: saving.save,
      global: true
    },
    { id: 'open-file', keys: menuKeys('open'), run: options.openFileDialog, fromField },
    // Emboss's own window leaves full screen for an Escape that those below and the document leave.
    {
      id: 'leave-full-screen',
      keys: 'Escape',
      run: () => leaveFullScreenOnEscape((getActiveEditorStoreOrNull() ?? store).state)
    },
    // Before the two below, which take Escape first.
    ...tourShortcuts(),
    // Escape stops following before it clears the selection.
    {
      id: 'stop-following',
      keys: 'Escape',
      run: () => {
        const active = getActiveEditorStoreOrNull()
        return active ? stopFollowingOnEscape(active) : false
      }
    },
    // An open comment card takes Escape first; with none open the editor's Escape runs.
    { id: 'close-comment-card', keys: 'Escape', run: () => useComments().closeCard() }
  ]
}

/** The editor's keyboard from the SDK, with the app's own keys added. */
export function registerKeyboardShortcuts(options: KeyboardShortcutOptions) {
  useEditorKeyboard({
    // Those of an open picture go first, and decline their keys while there is none.
    shortcuts: [...appShortcuts(options), ...pictureShortcuts()],
    ignore: restsForPicture,
    active: () => !isPainting()
  })
}
