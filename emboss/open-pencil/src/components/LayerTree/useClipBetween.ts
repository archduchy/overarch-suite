import { shallowRef } from 'vue'

import { clipChange, toggleClip } from '@open-pencil/vue/editor/commands'

import { layerAboveLine } from './clip-between'
import type { RowPointerOptions } from './useActionSweep'

/** Alt and a click on the line between two layers clips the upper one to the lower, or lets go. */
export function useClipBetween({ editor, viewport, rowHeight, rows, enabled }: RowPointerOptions) {
  /** Whether such a click would do something where the pointer is. */
  const isBetween = shallowRef(false)

  function reached(event: MouseEvent) {
    const list = viewport.value
    if (!list || !event.altKey || !enabled()) return null
    // The buttons of a row reach its edges, and one of them has a use for Alt of its own.
    if (event.target instanceof Element && event.target.closest('button')) return null
    const y = event.clientY - list.getBoundingClientRect().top
    const at = { scrollTop: list.scrollTop, rowHeight: rowHeight.value }
    const node = editor.graph.getNode(layerAboveLine(editor.graph, rows(), y, at) ?? '')
    return node && clipChange(editor.graph, [node]) ? node : null
  }

  function follow(event: MouseEvent) {
    isBetween.value = reached(event) !== null
  }

  function click(event: MouseEvent) {
    const node = reached(event)
    if (!node) return
    event.preventDefault()
    event.stopPropagation()
    toggleClip(editor, [node])
    follow(event)
  }

  return { isBetween, follow, click, leave: () => (isBetween.value = false) }
}
