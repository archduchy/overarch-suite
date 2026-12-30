import { noop } from 'es-toolkit/function'

import type { Editor } from '@open-pencil/core'
import { fontManager } from '@open-pencil/core/text'
import type { SceneNode } from '@open-pencil/scene-graph'

import { detachEditedFace } from '#vue/controls/typography/detach'
import type { TextAlignment } from '#vue/editor/commands/text-align'

type ShownStyle = Pick<SceneNode, 'fontFamily' | 'fontWeight' | 'italic' | 'textDecoration'>

/**
 * The formatting keys, over the selected characters of the text being edited, or over whole texts.
 * As in Figma each sets its style unless every character already has it, and then takes it away.
 */
export function createTextFormattingActions(store: Editor) {
  /** The style of each stretch of characters a key changes; an empty text answers for itself. */
  function shownStyles(node: SceneNode): ShownStyle[] {
    const styles = store.getTextSelectionStyles(node)
    return styles.length > 0 ? styles.map((style) => ({ ...node, ...style })) : [node]
  }

  function every(nodes: readonly SceneNode[], has: (style: ShownStyle) => boolean) {
    return nodes.every((node) => shownStyles(node).every(has))
  }

  function apply(nodes: readonly SceneNode[], changes: Partial<SceneNode>, label: string) {
    if (nodes.length === 0) return
    // What was typed before the key is a step before it.
    if (store.state.editingTextId) store.runTextEditStep(noop)
    store.undo.runBatch(label, () => {
      for (const node of nodes) {
        detachEditedFace(store, node, changes)
        store.updateNodeWithUndo(node.id, store.layerChanges(node.id, changes), label)
      }
    })
    for (const { id } of nodes) {
      const updated = store.graph.getNode(id)
      if (updated && store.state.editingTextId === id) store.textEditor?.rebuildParagraph(updated)
    }
    store.requestRender()
  }

  /** Applies a face to the texts whose families have it; others are left as they are, as in Figma. */
  function applyFace(
    nodes: readonly SceneNode[],
    changes: Partial<Pick<SceneNode, 'fontWeight' | 'italic'>>,
    label: string
  ) {
    const offered = nodes.filter((node) =>
      shownStyles(node).every((style) => {
        const { fontFamily, fontWeight, italic } = { ...style, ...changes }
        return fontManager.offersFace(fontFamily, fontWeight, italic)
      })
    )
    apply(offered, changes, label)
  }

  function toggleBold(...nodes: SceneNode[]) {
    const bold = every(nodes, (style) => style.fontWeight >= 700)
    applyFace(nodes, { fontWeight: bold ? 400 : 700 }, 'Toggle bold')
  }

  function toggleItalic(...nodes: SceneNode[]) {
    const italic = every(nodes, (style) => style.italic)
    applyFace(nodes, { italic: !italic }, 'Toggle italic')
  }

  function toggleDecoration(
    nodes: readonly SceneNode[],
    decoration: 'UNDERLINE' | 'STRIKETHROUGH',
    label: string
  ) {
    const on = every(nodes, (style) => style.textDecoration === decoration)
    apply(nodes, { textDecoration: on ? 'NONE' : decoration }, label)
  }

  /** Aligns the paragraphs of every text that isn't already aligned so, as one step. */
  function setAlignment(alignment: TextAlignment, ...nodes: SceneNode[]) {
    const others = nodes.filter((node) => node.textAlignHorizontal !== alignment)
    apply(others, { textAlignHorizontal: alignment }, 'Change text alignment')
  }

  return {
    setAlignment,
    toggleBold,
    toggleItalic,
    toggleUnderline: (...nodes: SceneNode[]) =>
      toggleDecoration(nodes, 'UNDERLINE', 'Toggle underline'),
    toggleStrikethrough: (...nodes: SceneNode[]) =>
      toggleDecoration(nodes, 'STRIKETHROUGH', 'Toggle strikethrough')
  }
}
