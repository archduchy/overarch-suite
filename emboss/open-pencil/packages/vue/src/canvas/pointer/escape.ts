import { useEventListener } from '@vueuse/core'
import { onScopeDispose, type Ref } from 'vue'

import type { Editor } from '@open-pencil/core'

import type { DragState } from '#vue/shared/input/types'

import { ESCAPABLE_DRAGS } from './drag'

/**
 * What each editor's canvases do with an Escape, by the editor's state: a stand-in that follows
 * the active tab shares that, not its identity, with the tab's own editor.
 */
const canvases = new WeakMap<Editor['state'], Set<() => boolean>>()

export interface DragEscapeOptions {
  /** The window the canvas hears keys from, null while it is hidden. */
  target: Readonly<Ref<Window | null>>
  drag: Readonly<Ref<DragState | null>>
  isEnabled: () => boolean
  /** Abandons the drag, putting back what it changed. */
  cancel: () => void
}

/** Has Escape abandon the canvas's drag before it does anything else. */
export function useDragEscape(
  editor: Editor,
  { target, drag, isEnabled, cancel }: DragEscapeOptions
): void {
  function take(): boolean {
    const type = drag.value?.type
    if (!type || !isEnabled()) return false
    // A vector edit marquee carries on through Escape, as in Figma, and keeps the path open.
    if (type === 'edit-marquee') return true
    if (!ESCAPABLE_DRAGS.has(type)) return false
    cancel()
    return true
  }

  const { state } = editor
  const takers = canvases.get(state) ?? new Set()
  canvases.set(state, takers.add(take))
  onScopeDispose(() => takers.delete(take))

  useEventListener(
    target,
    'keydown',
    (event: KeyboardEvent) => {
      if (event.code !== 'Escape' || event.isComposing || !take()) return
      event.preventDefault()
      event.stopImmediatePropagation()
    },
    { capture: true }
  )
}

/**
 * Hands an Escape to a drag in progress on one of the editor's canvases, and says whether it took
 * it. The editor's keyboard may hear the key before the canvas does.
 */
export function dragTakesEscape(editor: Editor): boolean {
  return [...(canvases.get(editor.state) ?? [])].some((take) => take())
}
