import { watchDebounced } from '@vueuse/core'
import { computed, shallowRef } from 'vue'

import { selectionColors, type SelectionColor } from '@open-pencil/core'
import type { Color } from '@open-pencil/scene-graph/primitives'

import { useEditor } from '#vue/editor/context'
import { useSceneComputed } from '#vue/internal/scene-computed'

/** The most colors of a page the picker lists. */
const MAX_PAGE_COLORS = 40

/**
 * How long the document rests before the page's colors are collected again. Dragging in the picker
 * edits it on every move, and each collection reads the whole page.
 */
const PAGE_COLORS_SETTLE_MS = 250

export interface DocumentColorVariable {
  id: string
  name: string
  color: Color
}

/** The colors a picker offers from the document: the page's paints and the color variables. */
export function useDocumentColors() {
  const editor = useEditor()
  const settledVersion = shallowRef(editor.state.sceneVersion)
  watchDebounced(
    () => editor.state.sceneVersion,
    (version) => {
      settledVersion.value = version
    },
    { debounce: PAGE_COLORS_SETTLE_MS }
  )
  /** Figma's "On this page": solid fill and stroke colors, most used first, once edits settle. */
  const pageColors = computed((): SelectionColor[] => {
    void settledVersion.value
    const ids = editor.graph.getChildren(editor.state.currentPageId).map((node) => node.id)
    return selectionColors(editor.graph, ids).slice(0, MAX_PAGE_COLORS)
  })
  const variables = useSceneComputed((): DocumentColorVariable[] =>
    editor.graph.getVariablesByType('COLOR').flatMap((variable) => {
      const color = editor.resolveColorVariable(variable.id)
      return color ? [{ id: variable.id, name: variable.name, color }] : []
    })
  )
  return { pageColors, variables }
}
