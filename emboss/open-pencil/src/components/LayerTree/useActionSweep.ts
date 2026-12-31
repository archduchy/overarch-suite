import { useEventListener } from '@vueuse/core'
import type { Ref } from 'vue'

import type { Editor } from '@open-pencil/core'
import type { LayerRow } from '@open-pencil/vue/primitives/LayerTree'

import { createLayerSweep, rowAt, type ReachedRow, type SweptAction } from './sweep'

/** What following the pointer over the rows of the layer list needs. */
export interface RowPointerOptions {
  editor: Editor
  viewport: Readonly<Ref<HTMLElement | null>>
  rowHeight: Readonly<Ref<number>>
  rows: () => readonly LayerRow[]
  enabled: () => boolean
}

function sweptAction(button: HTMLElement): SweptAction | null {
  const action = button.dataset.layerAction
  return action === 'lock' || action === 'visibility' ? action : null
}

/** Follows the pointer from a layer's eye or lock button over other rows (`createLayerSweep`). */
export function useActionSweep(options: RowPointerOptions) {
  const { editor, viewport, rowHeight, rows, enabled } = options
  let sweep: ReturnType<typeof createLayerSweep> | null = null
  let pointerId = -1
  let swallowsClick = false

  function reachedRow(event: PointerEvent): ReachedRow | null {
    const list = viewport.value
    if (!list) return null
    return rowAt(rows(), event.clientY - list.getBoundingClientRect().top, {
      scrollTop: list.scrollTop,
      rowHeight: rowHeight.value,
      height: list.clientHeight
    })
  }

  function start(event: PointerEvent) {
    sweep = null
    if (event.button !== 0 || !enabled() || !(event.target instanceof Element)) return
    const button = event.target.closest<HTMLElement>('[data-layer-action]')
    const action = button && sweptAction(button)
    const id = button?.closest<HTMLElement>('[data-node-id]')?.dataset.nodeId
    const row = reachedRow(event)
    if (!action || !id || !row) return
    pointerId = event.pointerId
    sweep = createLayerSweep(editor, action, row, id)
  }

  function move(event: PointerEvent) {
    if (!sweep || event.pointerId !== pointerId) return
    if ((event.buttons & 1) === 0) {
      sweep = null
      return
    }
    const row = reachedRow(event)
    if (row) sweep.reach(rows(), row)
  }

  function end(event: PointerEvent) {
    if (!sweep || event.pointerId !== pointerId) return
    swallowsClick = event.type === 'pointerup' && sweep.moved()
    sweep = null
    // The click of this release, on whatever holds both ends of the pull, comes before a timer.
    if (swallowsClick) setTimeout(() => (swallowsClick = false))
  }

  useEventListener(window, 'pointermove', move)
  useEventListener(window, ['pointerup', 'pointercancel'], end)
  useEventListener(window, 'blur', () => (sweep = null))
  useEventListener(
    window,
    'click',
    (event) => {
      if (!swallowsClick) return
      swallowsClick = false
      event.preventDefault()
      event.stopPropagation()
    },
    { capture: true }
  )

  return { start }
}
