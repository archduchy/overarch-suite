import { onClickOutside } from '@vueuse/core'
import { nextTick, ref, watch, type Ref } from 'vue'

import { blurTarget } from '#vue/shared/dom-events'

export interface InlineRenameState<T extends string> {
  editingId: Ref<T | null>
  start: (id: T, currentName: string) => void
  focusInput: (input: HTMLInputElement | null) => Promise<void>
  commit: (id: T, eventOrInput: Event | HTMLInputElement) => void
  cancel: () => void
  onKeydown: (e: KeyboardEvent) => void
}

export interface InlineRenameOptions<T extends string = string> {
  /**
   * Whether names can change now, as in a document that isn't read-only. While they can't, no
   * rename starts, and one under way closes without its text.
   */
  enabled?: () => boolean
  /**
   * Goes on to the name after `id`, or before it (Shift+Tab), once Tab has saved this one. Without
   * it, Tab leaves the field as in any form.
   */
  onTab?: (id: T, backwards: boolean) => void
}

export function useInlineRename<T extends string>(
  onCommit: (id: T, newName: string) => void,
  { enabled = () => true, onTab }: InlineRenameOptions<T> = {}
): InlineRenameState<T> {
  const editingId: Ref<T | null> = ref(null)
  const inputRef: Ref<HTMLInputElement | null> = ref(null)
  let originalName = ''
  let cleanupOutsideClick: (() => void) | undefined

  function start(id: T, currentName: string) {
    if (!enabled()) return
    editingId.value = id
    originalName = currentName
  }

  async function focusInput(input: HTMLInputElement | null) {
    if (input === inputRef.value) return
    inputRef.value = input
    cleanupOutsideClick?.()
    if (input) {
      cleanupOutsideClick = onClickOutside(inputRef, () => input.blur())
    }
    await nextTick()
    input?.focus()
    input?.select()
  }

  function commit(id: T, eventOrInput: Event | HTMLInputElement) {
    if (editingId.value !== id) return
    let input: HTMLInputElement | null
    if (eventOrInput instanceof HTMLInputElement) {
      input = eventOrInput
    } else {
      input = eventOrInput.target instanceof HTMLInputElement ? eventOrInput.target : null
    }
    if (!input) return
    const value = input.value.trim()
    // The field closes first: a rename that is refused must not leave it open.
    cancel()
    if (value && value !== originalName && enabled()) onCommit(id, value)
  }

  function cancel() {
    editingId.value = null
    inputRef.value = null
    cleanupOutsideClick?.()
    cleanupOutsideClick = undefined
  }

  function onKeydown(e: KeyboardEvent) {
    if (e.code === 'Enter') {
      blurTarget(e)
      return
    }

    if (e.code === 'Escape') {
      cancel()
      return
    }

    const id = editingId.value
    // Tab that picks a word an input method offers stays with it.
    if (e.code !== 'Tab' || !onTab || id === null || e.isComposing) return
    if (e.ctrlKey || e.metaKey || e.altKey) return
    e.preventDefault()
    commit(id, e)
    onTab(id, e.shiftKey)
  }

  watch(enabled, (can) => {
    if (!can) cancel()
  })

  return { editingId, start, focusInput, commit, cancel, onKeydown }
}
