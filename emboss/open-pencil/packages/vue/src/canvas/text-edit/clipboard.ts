import type { Editor } from '@open-pencil/core'
import type { SceneNode } from '@open-pencil/scene-graph'

import { clipboardLines, copyStyledText, type StyledText } from './styled-copy'

type TextClipboardOptions = {
  store: Editor
  insertText: (
    text: string,
    node: SceneNode,
    options?: { alone?: boolean; styled?: StyledText }
  ) => void
  deleteText: (node: SceneNode, forward: boolean) => void
  resetBlink: () => void
}

/**
 * The characters last copied while editing a text, in any open document. The system clipboard
 * holds their words; pasting those same words brings their styles back.
 */
let lastCopied: StyledText | null = null

export function createTextClipboardActions({
  store,
  insertText,
  deleteText,
  resetBlink
}: TextClipboardOptions) {
  /** Copies the selected characters, answering whether there were any. */
  function copySelection(): boolean {
    const editor = store.textEditor
    const range = editor?.getSelectionRange()
    const node = editor?.state ? store.graph.getNode(editor.state.nodeId) : null
    if (!range || !node) return false
    lastCopied = copyStyledText(store, node, ...range)
    void navigator.clipboard.writeText(lastCopied.text)
    return true
  }

  function handleCopy() {
    copySelection()
  }

  function handleCut(node: SceneNode | null) {
    if (!node || !copySelection()) return
    deleteText(node, false)
    resetBlink()
  }

  async function paste(node: SceneNode | null, { plain }: { plain: boolean }) {
    if (!store.textEditor || !node) return
    try {
      const text = clipboardLines(await navigator.clipboard.readText())
      // The edit can end, or move to another text, while the clipboard answers.
      const current = store.graph.getNode(node.id)
      if (!text || !current || store.state.editingTextId !== node.id) return
      // A spec's blocks take their styles from what they are, so words pasted there are plain.
      const styled = !plain && !store.specFormatting() && lastCopied?.text === text
      insertText(text, current, {
        alone: true,
        ...(styled ? { styled: lastCopied ?? undefined } : {})
      })
      resetBlink()
    } catch (error) {
      console.warn('Clipboard access denied:', error)
    }
  }

  return {
    handleCopy,
    handleCut,
    handlePaste: (node: SceneNode | null) => paste(node, { plain: false }),
    /** Pastes in the style of the text around it, as Figma's paste without formatting does. */
    handlePastePlain: (node: SceneNode | null) => paste(node, { plain: true })
  }
}
