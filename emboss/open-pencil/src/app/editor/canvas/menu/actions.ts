import type { Ref } from 'vue'

import { nodeToXPath } from '@open-pencil/core/xpath'

import { generatedCodeAsync, stylesheetOf } from '@/app/code/generated'
import { useComments } from '@/app/comments/use'
import type { EditorStore } from '@/app/editor/active-store'
import { copyLayersAsPNG } from '@/app/editor/canvas/menu/copy-png'
import {
  pasteClipboardOverSelection,
  pasteClipboardToReplace
} from '@/app/editor/clipboard/paste/replace'
import { pasteClipboardAsLayers } from '@/app/editor/clipboard/paste/web'
import {
  copySelectionProperties,
  pasteClipboardProperties
} from '@/app/editor/clipboard/properties'
import { executeClipboardCommand, pasteFromClipboard } from '@/app/editor/clipboard/system'
import { createTextClipboard } from '@/app/editor/clipboard/text'
import { canVectorizeImageNode, vectorizeImageNode } from '@/app/editor/vectorize'
import { notificationMessages } from '@/app/i18n/notifications'
import { toast } from '@/app/shell/ui'

export function createCanvasMenuActions(store: EditorStore, selectedIds: Ref<Set<string>>) {
  const copyText = createTextClipboard()
  const comments = useComments()

  function ids() {
    return [...selectedIds.value]
  }

  function execCommand(cmd: 'copy' | 'cut' | 'paste') {
    if (cmd === 'paste') {
      const { cursorCanvasX: ccx, cursorCanvasY: ccy } = store.state
      void pasteFromClipboard(store, ccx != null && ccy != null ? { x: ccx, y: ccy } : undefined)
      return
    }
    void executeClipboardCommand(store, cmd).then((ok) => {
      if (!ok) toast.error(notificationMessages.get().clipboardAccessBlocked)
      return undefined
    })
  }

  async function clipboardWrite(text: string | null, label: string) {
    if (text) await copyText(text, label)
  }

  async function copyNodeId() {
    const nodeIds = ids()
    if (nodeIds.length === 0) return
    const messages = notificationMessages.get()
    await clipboardWrite(
      nodeIds.join(', '),
      nodeIds.length > 1 ? messages.nodeIDs : messages.nodeID
    )
  }

  async function copyXPath() {
    const nodeIds = ids()
    if (nodeIds.length === 0) return
    const xpaths = nodeIds
      .map((id) => nodeToXPath(store.graph, id))
      .filter((xpath): xpath is string => xpath !== null)
    if (xpaths.length === 0) return
    const messages = notificationMessages.get()
    await clipboardWrite(xpaths.join('\n'), xpaths.length > 1 ? messages.xPaths : messages.xPath)
  }

  async function copyAsCSS() {
    const { code } = await generatedCodeAsync('html-css', 'css', store.graph, ids())
    await clipboardWrite(stylesheetOf(code), 'CSS')
  }

  function removeSelectedGuide() {
    const guide = store.state.guides.selected
    if (!guide) return
    store.removeGuide(guide.ownerId, guide.guideId)
    store.setSelectedGuide(null)
  }

  function selectLayer(id: string) {
    if (!store.graph.getNode(id)) return
    store.select([id])
    store.enterContainerOf(id)
  }

  /** Outlines a layer on the canvas while its entry is pointed at. */
  function highlightLayer(id: string, highlighted: boolean) {
    if (highlighted) store.setHoveredNode(id)
    else if (store.state.hoveredNodeId === id) store.setHoveredNode(null)
  }

  return {
    ids,
    selectLayer,
    highlightLayer,
    execCommand,
    removeSelectedGuide,
    toggleUI: () => {
      store.state.showUI = !store.state.showUI
    },
    toggleCommentsOnCanvas: comments.toggleOnCanvas,
    pasteToReplace: () => pasteClipboardToReplace(store),
    pasteOverSelection: () => pasteClipboardOverSelection(store),
    // Pastes where the menu was opened, as Paste here does.
    pasteAsLayers: () => {
      const { cursorCanvasX: x, cursorCanvasY: y } = store.state
      void pasteClipboardAsLayers(store, x != null && y != null ? { x, y } : undefined)
    },
    copyProperties: () => copySelectionProperties(store),
    pasteProperties: () => pasteClipboardProperties(store),
    clipboardWrite,
    copyNodeId,
    copyXPath,
    copyAsPNG: () => copyLayersAsPNG(store, ids()),
    copyAsCSS,
    canVectorizeImage: () => {
      void selectedIds.value
      return canVectorizeImageNode(store)
    },
    vectorizeImage: async () => {
      const nodeId = ids()[0]
      if (nodeId) await vectorizeImageNode(store, nodeId)
    }
  }
}
