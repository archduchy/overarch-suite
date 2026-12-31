import { computed } from 'vue'
import type { Component } from 'vue'
import IconComponent from '~icons/lucide/component'
import IconDownload from '~icons/lucide/download'
import IconEye from '~icons/lucide/eye'
import IconFile from '~icons/lucide/file'
import IconFolderOpen from '~icons/lucide/folder-open'
import IconLayers from '~icons/lucide/layers-2'
import IconPencil from '~icons/lucide/pencil'
import IconRedo from '~icons/lucide/redo-2'
import IconSave from '~icons/lucide/save'
import IconSettings from '~icons/lucide/settings'
import IconType from '~icons/lucide/type'
import IconUndo from '~icons/lucide/undo-2'
import IconVariables from '~icons/lucide/variable'
import IconZoomIn from '~icons/lucide/zoom-in'
import IconZoomOut from '~icons/lucide/zoom-out'

import { resolveEditorProfile } from '@open-pencil/core'
import type { BuiltinIOFormatId } from '@open-pencil/core/io'
import {
  formatShortcutKeys,
  isHidingOthers,
  useEditorCommands
} from '@open-pencil/vue/editor/commands'
import type { MenuEntry } from '@open-pencil/vue/editor/menu-model'
import { useViewportKind } from '@open-pencil/vue/editor/viewport-kind'
import { useMessages, useLocale } from '@open-pencil/vue/i18n'
import type {
  CommandPaletteGroup,
  CommandPaletteItem
} from '@open-pencil/vue/primitives/CommandPalette'

import { showRobloxExport } from '@/app/document/export/roblox/dialog'
import { createPlaceMenuActions } from '@/app/document/io/place'
import { useEditorStore } from '@/app/editor/active-store'
import { itemInPicture, pictureMenuLabel, restsInPicture } from '@/app/editor/picture-mode/menu'
import { withPictureCommands } from '@/app/editor/picture/commands'
import { setEditorMode, useSimpleMode } from '@/app/editor/simple'
import {
  shortMenuItems,
  withShowEverything,
  withShowEverythingCommand
} from '@/app/editor/simple/menus'
import { setSpellCheck, spellingPreferences } from '@/app/editor/spelling/preferences'
import { openSettingsDialog } from '@/app/settings/dialog'
import {
  setCommentsOnCanvas,
  setDesignIssuesOnCanvas,
  setMinimapShown,
  setSnappingPreference
} from '@/app/settings/preferences/apply'
import { appPreferences } from '@/app/settings/preferences/store'
import { createSharedEditorMenuActions } from '@/app/shell/menu/actions/editor'
import { createSelectionMenuActions } from '@/app/shell/menu/actions/selection'
import { createTabMenuActions } from '@/app/shell/menu/actions/tabs'
import { visibleMenuEntries } from '@/app/shell/menu/entry'
import { menuFeatureAvailable } from '@/app/shell/menu/features'
import { createHelpMenuActions } from '@/app/shell/menu/help'
import { createSaveMenuActions } from '@/app/shell/menu/save-actions'
import { APP_MENU_SCHEMA } from '@/app/shell/menu/schema'
import type {
  AppMenuActionItem,
  AppMenuEntry,
  AppMenuFeature,
  AppMenuGroupSchema,
  AppMenuIcon
} from '@/app/shell/menu/schema'
import { appMenuShortcut, appMenuShortcutLabel } from '@/app/shell/menu/shortcut'
import { useAppTheme } from '@/app/shell/theme'

export interface AppMenuGroup {
  label: string
  paletteIcon?: Component
  items: MenuEntry[]
}

const APP_MENU_ICONS: Record<AppMenuIcon, Component> = {
  download: IconDownload,
  eye: IconEye,
  file: IconFile,
  'folder-open': IconFolderOpen,
  layers: IconLayers,
  pencil: IconPencil,
  redo: IconRedo,
  save: IconSave,
  settings: IconSettings,
  type: IconType,
  undo: IconUndo,
  variables: IconVariables,
  component: IconComponent,
  'zoom-in': IconZoomIn,
  'zoom-out': IconZoomOut
}

function isVisible(entry: { target?: string; feature?: AppMenuFeature }): boolean {
  return entry.target !== 'native' && menuFeatureAvailable(entry.feature)
}

function isSeparator(entry: AppMenuEntry): entry is Extract<AppMenuEntry, { type: 'separator' }> {
  return entry.type === 'separator'
}

/** Submenus the command palette shows as the commands in them, not as one entry. */
const LISTED_BY_THEIR_ITEMS: ReadonlySet<string> = new Set([
  'selection.selectSame',
  'text.adjust',
  'view-outline-options',
  'view-pixel-preview-scale'
])

/** What changes layers without a command of its own, off while layers may not change. */
const EDITS_LAYERS: ReadonlySet<string> = new Set([
  'place',
  'cut',
  'paste',
  'paste-to-replace',
  'paste-over-selection',
  'paste-as-layers',
  'paste-properties',
  'selection.rename',
  'insert-icon',
  'text.bold',
  'text.italic',
  'text.underline',
  'text.strikethrough',
  'text.link',
  'text.align-left',
  'text.align-center',
  'text.align-right',
  'text.align-justified',
  'arrange.align-left',
  'arrange.align-center',
  'arrange.align-right',
  'arrange.align-top',
  'arrange.align-middle',
  'arrange.align-bottom'
])

export function useAppMenu() {
  const store = useEditorStore()
  const {
    commands,
    menuItem: commandMenuItem,
    otherPages,
    moveSelectionToPage,
    canEditLayers
  } = useEditorCommands()
  const menu = useMessages('menu')
  const simpleMessages = useMessages('simple')
  const pictureMessages = useMessages('picture')
  const pictureModeMessages = useMessages('painting')
  const robloxMessages = useMessages('roblox')
  const tourMessages = useMessages('tour')
  const simple = useSimpleMode()
  const { locale, availableLocales, localeLabels, setLocale } = useLocale()
  const { theme, setTheme } = useAppTheme()
  const { isMobile } = useViewportKind()

  const translatedMenuItemLabels: Partial<Record<string, keyof typeof menu.value>> = {
    new: 'new',
    'new-board': 'newBoard',
    'new-tab': 'newTab',
    open: 'open',
    'open-url': 'openURL',
    'join-board': 'joinBoard',
    place: 'place',
    'open-tour': 'openTour',
    diagnostics: 'diagnostics',
    'help-shortcuts': 'keyboardShortcuts',
    save: 'save',
    'save-as': 'saveAs',
    'save-to': 'saveTo',
    'save-clean-copy': 'saveCleanCopy',
    'save-version': 'saveToVersionHistory',
    'version-history': 'showVersionHistory',
    'export-selection': 'exportSelection',
    autosave: 'autosave',
    close: 'closeTab',
    'previous-tab': 'selectPreviousTab',
    'next-tab': 'selectNextTab',
    copy: 'copy',
    cut: 'cut',
    paste: 'paste',
    'paste-to-replace': 'pasteToReplace',
    'paste-over-selection': 'pasteOverSelection',
    'paste-as-layers': 'pasteAsLayers',
    'copy-properties': 'copyProperties',
    'paste-properties': 'pasteProperties',
    'selection.rename': 'renameSelection',
    'selection.selectSame': 'selectAllWithSame',
    find: 'find',
    'find-next': 'findNext',
    'find-previous': 'findPrevious',
    'find-and-replace': 'findAndReplace',
    'selection.moveToPage': 'moveToPage',
    'arrange-layout': 'autoArrange',
    isometric: 'isometric',
    language: 'language',
    preferences: 'preferences',
    settings: 'settings',
    variables: 'variables',
    components: 'components',
    'insert-icon': 'insertIcon',
    'view-rulers': 'rulers',
    'view-pixel-grid': 'pixelGrid',
    'view-outline-options': 'outlineOptions',
    'view-outline-hidden': 'outlineShowHidden',
    'view-outline-bounds': 'outlineShowBounds',
    'view-pixel-preview-scale': 'pixelPreviewScale',
    'view-pixel-preview-off': 'pixelPreviewOff',
    'view-pixel-preview-1x': 'pixelPreview1x',
    'view-pixel-preview-2x': 'pixelPreview2x',
    'view-multiplayer-cursors': 'multiplayerCursors',
    'view-design-issues': 'designIssues',
    'view-minimap': 'minimap',
    'view-comments': 'comments',
    'snap-geometry': 'snapToGeometry',
    'snap-objects': 'snapToObjects',
    'snap-pixel-grid': 'snapToPixelGrid',
    profiler: 'profiler',
    'toggle-ui': 'toggleUI',
    'toggle-preview': 'togglePreview',
    'play-prototype': 'playPrototype',
    'toggle-prototype-tab': 'togglePrototypeTab',
    'toggle-frame-play': 'playSelectedFrame',
    'toggle-ai': 'toggleAIChat',
    theme: 'theme',
    'theme-light': 'themeLight',
    'theme-dark': 'themeDark',
    'theme-auto': 'themeAuto',
    'zoom-in': 'zoomIn',
    'zoom-out': 'zoomOut',
    'view-split-right': 'splitRight',
    'view-split-down': 'splitDown',
    'text.bold': 'bold',
    'text.italic': 'italic',
    'text.underline': 'underline',
    'text.strikethrough': 'strikethrough',
    'text.link': 'addLink',
    'text.align-left': 'textAlignLeft',
    'text.align-center': 'textAlignCenter',
    'text.align-right': 'textAlignRight',
    'text.align-justified': 'textAlignJustified',
    'text.adjust': 'adjustText',
    'text.increase-size': 'increaseFontSize',
    'text.decrease-size': 'decreaseFontSize',
    'text.increase-weight': 'increaseFontWeight',
    'text.decrease-weight': 'decreaseFontWeight',
    'text.increase-line-height': 'increaseLineHeight',
    'text.decrease-line-height': 'decreaseLineHeight',
    'text.increase-letter-spacing': 'increaseLetterSpacing',
    'text.decrease-letter-spacing': 'decreaseLetterSpacing',
    'text.spell-check': 'spellCheck',
    'arrange.align-left': 'arrangeAlignLeft',
    'arrange.align-center': 'arrangeAlignCenter',
    'arrange.align-right': 'arrangeAlignRight',
    'arrange.align-top': 'arrangeAlignTop',
    'arrange.align-middle': 'arrangeAlignMiddle',
    'arrange.align-bottom': 'arrangeAlignBottom'
  }

  const languageMenu = computed<MenuEntry[]>(() =>
    availableLocales.map((code) => ({
      label: localeLabels[code],
      checked: locale.value === code,
      onCheckedChange: (checked: boolean) => {
        if (checked) setLocale(code)
      }
    }))
  )

  /** The commands shown as checkboxes, by what they show as checked. */
  const commandCheckState: Partial<Record<string, () => boolean>> = {
    'view.toggleGuides': () => store.state.showGuides !== false,
    'view.toggleOutlines': () => store.state.outlineView === true,
    'view.togglePixelPreview': () => Boolean(store.state.pixelPreview),
    'view.toggleAnnotations': () => store.state.showAnnotations !== false,
    'view.toggleInspect': () => resolveEditorProfile(store.state).inspecting,
    'view.hideOthers': () => isHidingOthers(store)
  }

  /** The outline view and pixel preview items, by whether each is on. */
  const viewCheckState: Partial<Record<string, () => boolean>> = {
    'view-outline-hidden': () => store.state.outlineShowHidden === true,
    'view-outline-bounds': () => store.state.outlineShowBounds === true,
    'view-pixel-preview-off': () => !store.state.pixelPreview,
    'view-pixel-preview-1x': () => store.state.pixelPreview === 1,
    'view-pixel-preview-2x': () => store.state.pixelPreview === 2
  }

  function exportSelection(format: BuiltinIOFormatId) {
    if (store.state.selectedIds.size > 0) void store.exportSelection(1, format)
  }

  const actions: Partial<Record<string, () => void>> = {
    ...createTabMenuActions(),
    ...createSaveMenuActions(),
    ...createPlaceMenuActions(),
    'export-selection': () => exportSelection('png'),
    ...createSelectionMenuActions(store),
    settings: openSettingsDialog,
    ...createHelpMenuActions(),
    'export-png': () => exportSelection('png'),
    'export-svg': () => exportSelection('svg'),
    'export-pptx': () => exportSelection('pptx'),
    'export-drawio': () => exportSelection('drawio'),
    'export-fig': () => exportSelection('fig'),
    'export-roblox': showRobloxExport,
    ...createSharedEditorMenuActions(setTheme, isMobile)
  }

  function itemAction(item: AppMenuActionItem): (() => void) | undefined {
    return actions[item.id]
  }

  function checked(item: AppMenuActionItem): boolean | undefined {
    switch (item.id) {
      case 'autosave':
        return store.state.autosaveEnabled
      case 'profiler':
        return store.renderer?.profiler.hudVisible ?? false
      case 'view-rulers':
        return store.state.showRulers
      case 'view-pixel-grid':
        return store.state.showPixelGrid !== false
      case 'view-multiplayer-cursors':
        return store.state.showRemoteCursors
      case 'view-design-issues':
        return appPreferences.value.designCheck.showOnCanvas
      case 'simple-mode':
        return appPreferences.value.editor.mode === 'simple'
      case 'view-minimap':
        return appPreferences.value.navigation.showMinimap
      case 'view-comments':
        return appPreferences.value.comments.showOnCanvas
      case 'text.spell-check':
        return spellingPreferences.value.enabled
      case 'snap-geometry':
        return store.state.snappingPreferences.geometry
      case 'snap-objects':
        return store.state.snappingPreferences.objects
      case 'snap-pixel-grid':
        return store.state.snappingPreferences.pixelGrid
      case 'theme-light':
        return theme.value === 'light'
      case 'theme-dark':
        return theme.value === 'dark'
      case 'theme-auto':
        return theme.value === 'auto'
      default:
        return viewCheckState[item.id]?.()
    }
  }
  function onCheckedChange(item: AppMenuActionItem): ((checked: boolean) => void) | undefined {
    switch (item.id) {
      case 'autosave':
        return (value: boolean) => {
          store.setAutosave(value)
        }
      case 'profiler':
        return () => store.toggleProfiler()
      case 'view-rulers':
        return (value: boolean) => {
          if (store.state.showRulers !== value) itemAction(item)?.()
        }
      case 'view-pixel-grid':
        return (value: boolean) => {
          if ((store.state.showPixelGrid !== false) !== value) itemAction(item)?.()
        }
      case 'view-multiplayer-cursors':
        return (value: boolean) => {
          if (store.state.showRemoteCursors !== value) itemAction(item)?.()
        }
      case 'view-design-issues':
        return (value: boolean) => setDesignIssuesOnCanvas(value)
      case 'simple-mode':
        return (value: boolean) => setEditorMode(value ? 'simple' : 'full')
      case 'view-minimap':
        return (value: boolean) => setMinimapShown(value)
      case 'view-comments':
        return (value: boolean) => setCommentsOnCanvas(value)
      case 'text.spell-check':
        return (value: boolean) => setSpellCheck(value)
      case 'snap-geometry':
        return (value: boolean) => setSnappingPreference('geometry', value)
      case 'snap-objects':
        return (value: boolean) => setSnappingPreference('objects', value)
      case 'snap-pixel-grid':
        return (value: boolean) => setSnappingPreference('pixelGrid', value)
      case 'theme-light':
      case 'theme-dark':
      case 'theme-auto':
        return (value: boolean) => {
          if (value) itemAction(item)?.()
        }
      default:
        // Picking the choice already made leaves it as it is; a switch flips either way.
        return viewCheckState[item.id]
          ? (value: boolean) => {
              if (value !== viewCheckState[item.id]?.()) itemAction(item)?.()
            }
          : undefined
    }
  }

  function disabled(item: AppMenuActionItem): boolean | undefined {
    if (EDITS_LAYERS.has(item.id) && !canEditLayers.value) return true
    switch (item.id) {
      case 'view-split-right':
      case 'view-split-down':
        return store.visiblePaneCount.value >= store.panes.maxVisiblePanes
      case 'copy-properties':
      case 'paste-properties':
        return store.state.selectedIds.size === 0
      // Its dialog offers the page's screens, so it runs with nothing selected too.
      case 'export-roblox':
        return false
      default:
        return undefined
    }
  }

  function menuLabel(entry: AppMenuActionItem): string {
    if (entry.id === 'simple-mode') return simpleMessages.value.simpleMode
    if (entry.id === 'tour.start') return tourMessages.value.menuItem
    if (entry.id === 'export-roblox') return robloxMessages.value.menuItem
    const key = translatedMenuItemLabels[entry.id]
    if (key) return menu.value[key]
    return pictureMenuLabel(entry.id, pictureModeMessages.value) ?? entry.label
  }

  function resolvePalette(entry: AppMenuActionItem) {
    return entry.palette
      ? {
          ...entry.palette,
          label: entry.palette.label ? menu.value[entry.palette.label] : undefined,
          icon: entry.palette.icon ? APP_MENU_ICONS[entry.palette.icon] : undefined
        }
      : undefined
  }

  function buildEntry(entry: AppMenuEntry): MenuEntry | null {
    if (!isVisible(entry)) return null
    if (isSeparator(entry)) return { separator: true }

    if (entry.id === 'language') {
      return { label: menuLabel(entry), sub: languageMenu.value }
    }

    // No `menuId`: the palette lists the commands in it, not the submenu itself.
    if (LISTED_BY_THEIR_ITEMS.has(entry.id)) {
      return { label: menuLabel(entry), sub: visibleMenuEntries((entry.sub ?? []).map(buildEntry)) }
    }

    if (entry.id === 'selection.moveToPage') {
      if (otherPages.value.length === 0) return null
      const disabled = !commands['selection.moveToPage'].enabled.value
      return {
        label: menuLabel(entry),
        disabled,
        sub: otherPages.value.map((page) => ({
          label: page.name,
          disabled,
          action: () => moveSelectionToPage(page.id)
        }))
      }
    }

    if (entry.command) {
      const command = commandMenuItem(entry.command, appMenuShortcut(entry.id))
      const item = itemInPicture(store, entry.command, command)
      const isOn = commandCheckState[entry.command]
      if (isOn) {
        item.checked = isOn()
        item.onCheckedChange = (value) => {
          if (value !== isOn()) item.action?.()
        }
      }
      return {
        ...item,
        menuId: entry.id,
        palette: resolvePalette(entry),
        paletteShortcut: appMenuShortcut(entry.id)
      }
    }

    return {
      menuId: entry.id,
      label: menuLabel(entry),
      palette: resolvePalette(entry),
      paletteShortcut: entry.shortcut,
      shortcut: appMenuShortcutLabel(entry.id),
      action: itemAction(entry),
      disabled: restsInPicture(store, entry.id) || disabled(entry),
      checked: checked(entry),
      onCheckedChange: onCheckedChange(entry),
      sub: entry.sub ? visibleMenuEntries(entry.sub.map(buildEntry)) : undefined
    }
  }

  function groupLabel(group: AppMenuGroupSchema): string {
    const key = group.label.toLowerCase()
    return key in menu.value ? menu.value[key as keyof typeof menu.value] : group.label
  }

  function buildGroup(group: AppMenuGroupSchema): AppMenuGroup | null {
    if (!isVisible(group)) return null
    return {
      label: groupLabel(group),
      paletteIcon: group.paletteIcon ? APP_MENU_ICONS[group.paletteIcon] : undefined,
      items: visibleMenuEntries(group.items.map(buildEntry))
    }
  }

  function paletteEntries(entry: MenuEntry, fallbackIcon?: Component): CommandPaletteItem[] {
    if ('separator' in entry) return []
    const children = entry.sub?.flatMap((child) => paletteEntries(child, fallbackIcon)) ?? []
    if (!entry.menuId) return children
    // A submenu does nothing itself, so its name finds the commands in it.
    if (!entry.action && !entry.onCheckedChange)
      return children.map((child) => ({
        ...child,
        keywords: [...(child.keywords ?? []), entry.label]
      }))

    const item: CommandPaletteItem = {
      id: entry.menuId,
      label: entry.palette?.label ?? entry.label,
      icon: entry.palette?.icon ?? fallbackIcon,
      shortcut: entry.paletteShortcut
        ? { keys: formatShortcutKeys(entry.paletteShortcut) }
        : undefined,
      description: entry.palette?.description,
      keywords: entry.palette?.keywords,
      disabled: entry.disabled,
      checked: entry.onCheckedChange ? entry.checked : undefined,
      onSelect:
        entry.action ??
        (entry.onCheckedChange ? () => entry.onCheckedChange?.(!entry.checked) : undefined)
    }
    return [item, ...children]
  }

  /** What the simple editor's menus keep while it changes the canvas, so it can be put back. */
  const keptWhile: Partial<Record<string, () => boolean>> = {
    'view.toggleGuides': () => store.state.showGuides === false,
    'view.hideOthers': () => isHidingOthers(store),
    'view.toggleOutlines': () => store.state.outlineView === true,
    'view.togglePixelPreview': () => Boolean(store.state.pixelPreview),
    'view.toggleInspect': () => resolveEditorProfile(store.state).inspecting
  }

  /** A menu as the simple editor has it: a short list that ends with the way to everything. */
  function shortGroup(group: AppMenuGroupSchema): AppMenuGroup | null {
    const items = shortMenuItems(group.items, (id) => keptWhile[id]?.() === true)
    if (items.every(isSeparator)) return null
    const built = buildGroup({ ...group, items })
    return (
      built && {
        ...built,
        items: withShowEverything(built.items, {
          label: simpleMessages.value.showEverything,
          testId: 'menu-show-everything',
          action: () => setEditorMode('full')
        })
      }
    )
  }

  const allMenus = computed<AppMenuGroup[]>(() =>
    APP_MENU_SCHEMA.map(buildGroup).filter((group): group is AppMenuGroup => group !== null)
  )
  // Help is short as it is, and none of it is about the editor.
  const topMenus = computed<AppMenuGroup[]>(() =>
    simple.value
      ? APP_MENU_SCHEMA.map((group) =>
          group.label === 'Help' ? buildGroup(group) : shortGroup(group)
        ).filter((group): group is AppMenuGroup => group !== null)
      : allMenus.value
  )

  // The search knows every command, whichever editor shows.
  const commandGroups = computed<CommandPaletteGroup[]>(() => {
    const menus = allMenus.value.map((group) => ({
      id: group.label.toLowerCase(),
      label: group.label,
      items: group.items.flatMap((entry) => paletteEntries(entry, group.paletteIcon))
    }))
    const groups = withPictureCommands(menus, store, pictureMessages.value)
    return appPreferences.value.editor.mode === 'simple'
      ? withShowEverythingCommand(groups, {
          label: simpleMessages.value.showEverything,
          onSelect: () => setEditorMode('full')
        })
      : groups
  })

  return { topMenus, commandGroups }
}
