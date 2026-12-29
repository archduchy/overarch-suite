import { compact } from 'es-toolkit'
import { computed, type Component, type Ref } from 'vue'

import type { Editor } from '@open-pencil/core'
import { readSpecMarkdown } from '@open-pencil/core/specs'
import type { SceneNode } from '@open-pencil/scene-graph'
import { formatShortcut, type useEditorCommands } from '@open-pencil/vue/editor/commands'
import type { MenuEntry } from '@open-pencil/vue/editor/menu-model'

import type { CanvasContextTarget } from '@/app/editor/canvas/context-selection'
import type { createCanvasMenuActions } from '@/app/editor/canvas/menu/actions'
import {
  CANVAS_COPY_AS_ACTIONS,
  CANVAS_COPY_AS_GROUP_TEST_ID,
  CANVAS_PROPERTIES_ACTIONS,
  CANVAS_SELECT_LAYER_TEST_ID,
  CANVAS_VECTORIZE_TEST_ID,
  type CanvasContextActionId,
  type CanvasContextActionMeta
} from '@/app/editor/canvas/menu/registry'
import { appMenuShortcutLabel } from '@/app/shell/menu/shortcut'

type CanvasMenuActions = ReturnType<typeof createCanvasMenuActions>
type CommandMenuItem = ReturnType<typeof useEditorCommands>['menuItem']

export type CanvasMenuLabels = {
  copy: string
  cut: string
  pasteHere: string
  pasteToReplace: string
  pasteOverSelection: string
  pasteAsLayers: string
  removeGuide: string
  toggleUI: string
  hideComments: string
  copyPasteAs: string
  selectLayer: string
  copyAsText: string
  copyAsSVG: string
  copyAsPNG: string
  copyAsJSX: string
  copyAsMarkdown: string
  copyAsCSS: string
  copyNodeId: string
  copyXPath: string
  copyProperties: string
  pasteProperties: string
  convertToVector: string
}

/** What decides which canvas menu a right-click opens. */
export type CanvasMenuState = {
  /** What a right-click on the canvas landed on; the layers panel's menu has none. */
  target?: CanvasContextTarget
  commenting: boolean
  guideSelected: boolean
  hasSelection: boolean
  /** Whether layers may change; a version being viewed still copies, but pastes nothing. */
  canEditLayers: boolean
  canVectorizeImage: boolean
}

/** A layer under the right-click, as the menu lists it. */
export type CanvasMenuLayer = { id: string; name: string; icon: Component; locked: boolean }

export type CanvasMenuSources = {
  editor: Editor
  actions: CanvasMenuActions
  commandMenuItem: CommandMenuItem
  /** The layer commands, from the menu model shared with the layers panel. */
  layerEntries: readonly MenuEntry[]
  /** The layers under a right-click on the canvas, the top one first. */
  layersUnder: readonly CanvasMenuLayer[]
  labels: CanvasMenuLabels
}

const separator: MenuEntry = { separator: true }

function runAsync(action: () => Promise<void>) {
  return () => {
    void action()
  }
}

function copyAction(
  id: CanvasContextActionId,
  editor: Editor,
  actions: CanvasMenuActions
): () => void {
  switch (id) {
    case 'copy-as-text':
      return runAsync(() =>
        actions.clipboardWrite(editor.copySelectionAsText(actions.ids()), 'text')
      )
    case 'copy-as-svg':
      return runAsync(async () =>
        actions.clipboardWrite(await editor.copySelectionAsSVG(actions.ids()), 'SVG')
      )
    case 'copy-as-png':
      return runAsync(actions.copyAsPNG)
    case 'copy-as-jsx':
      return runAsync(() => actions.clipboardWrite(editor.copySelectionAsJSX(actions.ids()), 'JSX'))
    case 'copy-as-css':
      return runAsync(actions.copyAsCSS)
    case 'copy-as-markdown':
      return runAsync(async () =>
        actions.clipboardWrite(await selectedSpecsMarkdown(editor, actions.ids()), 'Markdown')
      )
    case 'copy-node-id':
      return runAsync(actions.copyNodeId)
    case 'copy-xpath':
      return runAsync(actions.copyXPath)
    case 'copy-properties':
      return runAsync(actions.copyProperties)
    case 'paste-properties':
      return runAsync(actions.pasteProperties)
    default: {
      const exhaustive: never = id
      return exhaustive
    }
  }
}

/** The specs among `ids`, which Copy as Markdown copies; none unless every one is a spec. */
function selectedSpecs(editor: Editor, ids: readonly string[]): SceneNode[] {
  const nodes = compact(ids.map((id) => editor.graph.getNode(id)))
  return nodes.length > 0 && nodes.every((node) => node.type === 'SPEC') ? nodes : []
}

/** The Markdown of the selected specs, one after another. */
async function selectedSpecsMarkdown(editor: Editor, ids: readonly string[]): Promise<string> {
  const markdown = await Promise.all(
    selectedSpecs(editor, ids).map((spec) => readSpecMarkdown(editor.graph, spec))
  )
  return markdown.join('\n')
}

function copyPasteAsEntry(
  { canEditLayers }: CanvasMenuState,
  { editor, actions, labels }: CanvasMenuSources
): MenuEntry {
  const item = (meta: CanvasContextActionMeta): MenuEntry => ({
    label: labels[meta.labelKey],
    testId: meta.testId,
    shortcut: formatShortcut(meta.shortcut),
    disabled: meta.id === 'paste-properties' && !canEditLayers,
    action: copyAction(meta.id, editor, actions)
  })
  return {
    label: labels.copyPasteAs,
    testId: CANVAS_COPY_AS_GROUP_TEST_ID,
    sub: [
      // Markdown is a spec's own text, so only a selection of specs offers it.
      ...CANVAS_COPY_AS_ACTIONS.filter(
        (meta) => meta.id !== 'copy-as-markdown' || selectedSpecs(editor, actions.ids()).length > 0
      ).map(item),
      separator,
      ...CANVAS_PROPERTIES_ACTIONS.map(item)
    ]
  }
}

/** The layers on top of one another under the pointer, to pick one; nothing when there is one. */
function selectLayerEntries({ layersUnder, actions, labels }: CanvasMenuSources): MenuEntry[] {
  if (layersUnder.length < 2) return []
  return [
    {
      label: labels.selectLayer,
      testId: CANVAS_SELECT_LAYER_TEST_ID,
      sub: layersUnder.map(({ id, name, icon, locked }) => ({
        label: name,
        icon,
        locked,
        action: () => actions.selectLayer(id),
        onHighlight: (highlighted) => actions.highlightLayer(id, highlighted)
      }))
    }
  ]
}

/** The clipboard, which the layer commands follow without a separator. */
function clipboardEntries(state: CanvasMenuState, { actions, labels }: CanvasMenuSources) {
  const noSelection = !state.hasSelection
  const fixed = !state.canEditLayers
  return [
    {
      label: labels.copy,
      shortcut: appMenuShortcutLabel('copy'),
      testId: 'context-copy',
      disabled: noSelection,
      action: () => actions.execCommand('copy')
    },
    {
      label: labels.cut,
      shortcut: appMenuShortcutLabel('cut'),
      testId: 'context-cut',
      disabled: noSelection || fixed,
      action: () => actions.execCommand('cut')
    },
    {
      label: labels.pasteHere,
      shortcut: appMenuShortcutLabel('paste'),
      testId: 'context-paste',
      disabled: fixed,
      action: () => actions.execCommand('paste')
    },
    {
      label: labels.pasteToReplace,
      testId: 'context-paste-to-replace',
      disabled: noSelection || fixed,
      action: runAsync(actions.pasteToReplace)
    },
    {
      label: labels.pasteOverSelection,
      shortcut: appMenuShortcutLabel('paste-over-selection'),
      testId: 'context-paste-over-selection',
      disabled: noSelection || fixed,
      action: runAsync(actions.pasteOverSelection)
    },
    {
      label: labels.pasteAsLayers,
      testId: 'context-paste-as-layers',
      disabled: fixed,
      action: actions.pasteAsLayers
    }
  ] satisfies MenuEntry[]
}

/**
 * The Comment tool's short menu, as in Figma: on a layer, whether it shows and is locked; then
 * how the canvas looks.
 */
function commentEntries(onLayer: boolean, { actions, commandMenuItem, labels }: CanvasMenuSources) {
  const layer = onLayer
    ? [
        commandMenuItem('selection.toggleVisibility'),
        commandMenuItem('selection.toggleLock'),
        separator
      ]
    : []
  return [
    ...layer,
    {
      label: labels.toggleUI,
      shortcut: appMenuShortcutLabel('toggle-ui'),
      testId: 'context-toggle-ui',
      action: actions.toggleUI
    },
    {
      label: labels.hideComments,
      shortcut: appMenuShortcutLabel('view-comments'),
      testId: 'context-hide-comments',
      action: actions.toggleCommentsOnCanvas
    }
  ] satisfies MenuEntry[]
}

/** Every entry of the menu a right-click on the canvas or a layer row opens. */
export function buildCanvasMenu(state: CanvasMenuState, sources: CanvasMenuSources): MenuEntry[] {
  const { target, commenting } = state
  if (commenting && target && target !== 'guide') return commentEntries(target === 'layer', sources)
  if (state.guideSelected) {
    return [
      {
        label: sources.labels.removeGuide,
        testId: 'context-remove-guide',
        disabled: !state.canEditLayers,
        action: sources.actions.removeSelectedGuide
      }
    ]
  }
  const entries: MenuEntry[] = [
    ...clipboardEntries(state, sources),
    ...selectLayerEntries(sources),
    ...sources.layerEntries
  ]
  if (!state.hasSelection) return entries
  if (state.canVectorizeImage) {
    entries.push(separator, {
      label: sources.labels.convertToVector,
      testId: CANVAS_VECTORIZE_TEST_ID,
      disabled: !state.canEditLayers,
      action: runAsync(sources.actions.vectorizeImage)
    })
  }
  return [...entries, separator, copyPasteAsEntry(state, sources)]
}

export function useCanvasContextMenu(
  state: () => Omit<CanvasMenuState, 'canVectorizeImage'>,
  sources: () => Omit<CanvasMenuSources, 'actions'>,
  actions: CanvasMenuActions
): Ref<MenuEntry[]> {
  return computed(() => {
    const current = state()
    return buildCanvasMenu(
      { ...current, canVectorizeImage: current.hasSelection && actions.canVectorizeImage() },
      { ...sources(), actions }
    )
  })
}
