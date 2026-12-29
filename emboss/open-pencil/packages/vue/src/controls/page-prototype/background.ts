import { tryOnScopeDispose } from '@vueuse/core'
import { computed } from 'vue'

import { BLACK } from '@open-pencil/scene-graph/constants'
import type { Color } from '@open-pencil/scene-graph/primitives'

import { useUndoBatch } from '#vue/controls/undo-batch/use'
import { useEditor } from '#vue/editor/context'
import { useSceneComputed } from '#vue/internal/scene-computed/use'

const LABEL = 'Set prototype background'

/** The color around the current page's playing prototypes, and the edits a color field makes. */
export function usePrototypeBackground() {
  const editor = useEditor()
  const batch = useUndoBatch(editor.undo, editor.beginInteractiveEdit)
  const stored = useSceneComputed(
    () => editor.graph.getNode(editor.state.currentPageId)?.prototypeBackground ?? null
  )
  /** Black on a page that names no color. */
  const color = computed<Color>(() => stored.value ?? { ...BLACK })

  /** Ends the edit a picker has open; null while it has none. */
  let endPicking: (() => void) | null = null
  function settle(end: () => void) {
    const done = endPicking
    if (!done) return
    endPicking = null
    try {
      end()
    } finally {
      done()
    }
  }
  const commit = () => settle(() => editor.undo.commitBatch())
  const cancel = () => settle(() => editor.undo.rollbackBatch())

  /** Changes the color as a color field does: one undo step until `commit`, none after `cancel`. */
  function pick(next: Color) {
    if (!endPicking) {
      batch.flush()
      editor.undo.beginBatch(LABEL)
      endPicking = editor.beginInteractiveEdit()
    }
    editor.setPrototypeBackground(next)
  }

  /** Changes how see-through the color is; a scrubbed run of values is one undo step. */
  function setOpacity(a: number) {
    commit()
    batch.ensure('prototype-background-opacity', LABEL)
    editor.setPrototypeBackground({ ...color.value, a })
  }

  // Undo and redo commit the change being picked first, so they never step past it.
  const stopSettling = editor.undo.onBeforeHistory(commit)
  tryOnScopeDispose(() => {
    commit()
    stopSettling()
  })

  return { color, setOpacity, pick, commit, cancel }
}
