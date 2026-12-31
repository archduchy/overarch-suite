import { mapKeys, mapValues } from 'es-toolkit/object'
import type { Ref } from 'vue'

import type { SceneNode } from '@open-pencil/scene-graph'
import { createTextFormattingActions } from '@open-pencil/vue/canvas/text-edit'

import { toggleChatPanel } from '@/app/ai/chat/panel'
import { useEditorStore } from '@/app/editor/active-store'
import { TEXT_ALIGN_MENU_IDS, TEXT_ALIGNMENTS } from '@/app/editor/align-text'
import {
  copySelectionProperties,
  pasteClipboardProperties
} from '@/app/editor/clipboard/properties'
import { openFindFromMenu } from '@/app/editor/find/open'
import { playPrototype, togglePrototypeTab } from '@/app/editor/prototype/open'
import { toggleEditorMode } from '@/app/editor/simple'
import { setSpellCheck, spellingPreferences } from '@/app/editor/spelling/preferences'
import { requestTextLink } from '@/app/editor/text-link'
import { createSelectedTextSteps, TEXT_STEP_MENU_IDS } from '@/app/editor/text-steps'
import { openVariablesDialog } from '@/app/editor/tokens/dialog'
import { openLibraryBrowser } from '@/app/libraries/browser/request'
import {
  setCommentsOnCanvas,
  setDesignIssuesOnCanvas,
  setMinimapShown,
  setSnappingPreference
} from '@/app/settings/preferences/apply'
import { appPreferences } from '@/app/settings/preferences/store'
import { onCanvasSelection } from '@/app/shell/commands/focused'
import { ALIGN_ITEMS } from '@/app/shell/menu/align'

const store = useEditorStore()

export function alignSelected(
  axis: 'horizontal' | 'vertical',
  align: 'min' | 'center' | 'max'
): void {
  store.alignNodes([...store.state.selectedIds], axis, align)
}

const formatting = createTextFormattingActions(store)

/** Runs a formatting key's action on every selected text, or on the characters being edited. */
function onSelectedTexts(toggle: (...nodes: SceneNode[]) => void) {
  return onCanvasSelection(() =>
    toggle(...store.selectedNodes.value.filter((node) => node.type === 'TEXT'))
  )
}

/** Text → Adjust, by menu item. */
const textStepActions = mapValues(
  mapKeys(createSelectedTextSteps(store), (_, step) => TEXT_STEP_MENU_IDS[step]),
  onCanvasSelection
)

const textAlignActions = Object.fromEntries(
  TEXT_ALIGNMENTS.map((alignment) => [
    TEXT_ALIGN_MENU_IDS[alignment],
    onSelectedTexts((...nodes) => formatting.setAlignment(alignment, ...nodes))
  ])
)

export function createSharedEditorMenuActions(
  setTheme: (theme: 'light' | 'dark' | 'auto') => void,
  isMobile: Ref<boolean>
) {
  return {
    'copy-properties': onCanvasSelection(() => void copySelectionProperties(store)),
    'paste-properties': onCanvasSelection(() => void pasteClipboardProperties(store)),
    find: () => openFindFromMenu(store),
    'find-next': () => void store.find.step(1),
    'find-previous': () => void store.find.step(-1),
    'find-and-replace': () => void store.find.open({ replace: true }),
    'zoom-in': () => store.applyZoom(-100, window.innerWidth / 2, window.innerHeight / 2),
    'zoom-out': () => store.applyZoom(100, window.innerWidth / 2, window.innerHeight / 2),
    'view-split-right': () => store.splitPane(store.activePaneId.value, 'horizontal'),
    'view-split-down': () => store.splitPane(store.activePaneId.value, 'vertical'),
    'view-rulers': () => {
      store.state.showRulers = !store.state.showRulers
      store.requestRepaint()
    },
    'view-pixel-grid': () => {
      store.state.showPixelGrid = store.state.showPixelGrid === false
      store.requestRepaint()
    },
    'view-outline-hidden': () => {
      store.state.outlineShowHidden = !store.state.outlineShowHidden
      store.requestRepaint()
    },
    'view-outline-bounds': () => {
      store.state.outlineShowBounds = !store.state.outlineShowBounds
      store.requestRepaint()
    },
    'view-pixel-preview-off': () => {
      store.state.pixelPreview = 0
      store.requestRepaint()
    },
    'view-pixel-preview-1x': () => {
      store.state.pixelPreview = 1
      store.requestRepaint()
    },
    'view-pixel-preview-2x': () => {
      store.state.pixelPreview = 2
      store.requestRepaint()
    },
    'view-multiplayer-cursors': () => {
      store.state.showRemoteCursors = !store.state.showRemoteCursors
      store.requestRepaint()
    },
    'view-design-issues': () =>
      setDesignIssuesOnCanvas(!appPreferences.value.designCheck.showOnCanvas),
    'view-minimap': () => setMinimapShown(!appPreferences.value.navigation.showMinimap),
    'view-comments': () => setCommentsOnCanvas(!appPreferences.value.comments.showOnCanvas),
    'snap-geometry': () =>
      setSnappingPreference('geometry', !store.state.snappingPreferences.geometry),
    'snap-objects': () =>
      setSnappingPreference('objects', !store.state.snappingPreferences.objects),
    'snap-pixel-grid': () =>
      setSnappingPreference('pixelGrid', !store.state.snappingPreferences.pixelGrid),
    'simple-mode': toggleEditorMode,
    'toggle-ui': () => {
      store.state.showUI = !store.state.showUI
    },
    'toggle-preview': () => store.togglePlay(),
    'play-prototype': () => playPrototype(store),
    'toggle-prototype-tab': () => togglePrototypeTab(store),
    // Play from a title's ▶, for the keyboard and the command palette: the selected frame, or
    // stopping it while it plays.
    'toggle-frame-play': () => {
      const [frameId] = store.state.selectedIds
      if (!frameId) return
      if (store.framePlay(frameId).state !== null) store.stopFrame(frameId)
      else store.playFrame(frameId)
    },
    'toggle-ai': () => toggleChatPanel(store, isMobile.value),
    'insert-icon': () => {
      store.state.iconPickerOpen = true
    },
    variables: () => openVariablesDialog(store),
    components: () => openLibraryBrowser(),
    'theme-light': () => setTheme('light'),
    'theme-dark': () => setTheme('dark'),
    'theme-auto': () => setTheme('auto'),
    'text.bold': onSelectedTexts(formatting.toggleBold),
    'text.italic': onSelectedTexts(formatting.toggleItalic),
    'text.underline': onSelectedTexts(formatting.toggleUnderline),
    'text.strikethrough': onSelectedTexts(formatting.toggleStrikethrough),
    'text.link': onCanvasSelection(requestTextLink),
    ...textAlignActions,
    ...textStepActions,
    'text.spell-check': () => setSpellCheck(!spellingPreferences.value.enabled),
    ...mapValues(ALIGN_ITEMS, ([axis, align]) =>
      onCanvasSelection(() => alignSelected(axis, align))
    )
  }
}
