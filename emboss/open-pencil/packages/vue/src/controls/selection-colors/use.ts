import { computed, shallowRef, watch } from 'vue'

import {
  recolorSelectionPaints,
  selectionColorPaints,
  selectionColors,
  selectionColorsShown,
  type SelectionColor,
  type SelectionPaint
} from '@open-pencil/core'

import { useUndoBatch } from '#vue/controls/undo-batch/use'
import { useEditor } from '#vue/editor/context'
import { useSceneComputed } from '#vue/internal/scene-computed/use'

/**
 * Figma's Selection colors for the current selection: each colour its layers and their
 * descendants fill or stroke with, and an edit that recolours every paint using it. An edit keeps to
 * the paints its row had at the start, so a layer whose colour it passes on the way is left alone.
 * Until the edit ends, or a row's picker closes, the list keeps its order, so the row stays put.
 */
export function useSelectionColors() {
  const editor = useEditor()
  let pickerOpen = false
  /** Whether changes are being gathered into one undo step, whose end is told. */
  let gathering = false
  const batch = useUndoBatch(editor.undo, () => {
    const end = editor.beginInteractiveEdit()
    gathering = true
    return () => {
      gathering = false
      if (!pickerOpen) release()
      end()
    }
  })
  const ids = useSceneComputed(() => [...editor.state.selectedIds])
  const selected = computed(() => ids.value.join(' '))
  // A move, resize, or rotation changes no colour, so the list is not walked again mid-drag.
  let last: SelectionColor[] = []
  const live = useSceneComputed(() => {
    if (!editor.state.transforming) last = selectionColors(editor.graph, ids.value)
    return last
  })
  const frozen = shallowRef<SelectionColor[] | null>(null)
  /** The paints of each row that is being edited. */
  const held = new Map<number, SelectionPaint[]>()
  const colors = computed(() => frozen.value ?? live.value)
  const shown = useSceneComputed(
    () => live.value.length > 0 && selectionColorsShown(editor.graph, ids.value)
  )

  /** Lets the list follow the document again. */
  function release() {
    held.clear()
    frozen.value = null
  }

  // Other layers have colours of their own, also while the last change to these still waits.
  watch(
    selected,
    () => {
      held.clear()
      if (!pickerOpen) frozen.value = null
    },
    { flush: 'sync' }
  )

  /** Recolours every paint that used the colour in row `index` when its edit began. */
  function replace(index: number, to: Pick<SelectionColor, 'color' | 'opacity'>) {
    const list = colors.value
    const from = list.at(index)
    if (!from) return
    batch.ensure(`selection-color:${index}`, 'Change selection color')
    const paints = held.get(index) ?? selectionColorPaints(editor.graph, ids.value, from)
    if (pickerOpen || gathering) {
      held.set(index, paints)
      frozen.value = list.map((entry, row) => (row === index ? { ...entry, ...to } : entry))
    }
    for (const { id, changes } of recolorSelectionPaints(editor.graph, paints, to))
      editor.updateNodeWithUndo(id, changes, 'Change selection color')
  }

  /** Starts editing a row in its picker: the list keeps its order until `finish`. */
  function begin() {
    batch.flush()
    held.clear()
    pickerOpen = true
    frozen.value = [...live.value]
  }

  /** Ends an edit: commits it as one undo step and lets the list re-sort. */
  function finish() {
    batch.flush()
    pickerOpen = false
    release()
  }

  return { colors, shown, replace, begin, finish }
}
