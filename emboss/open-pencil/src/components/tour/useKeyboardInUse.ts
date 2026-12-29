import { useEventListener } from '@vueuse/core'
import { ref } from 'vue'

import { activeTab } from '@/app/tabs'

/** Keys that get a person around without a mouse; the others are used with one too. */
const WAYS = /^(Tab|Enter|F6|Arrow.*)$/

/**
 * Whether the person gets around with the keyboard rather than a mouse or a finger, by what they
 * used last. Typing into a text of the document says neither. Ask before the tour starts, so it
 * knows how the person came to it.
 */
export function useKeyboardInUse() {
  const keyboard = ref(false)
  const typing = () => (activeTab.value?.store.state.editingTextId ?? null) !== null
  useEventListener(
    window,
    'keydown',
    ({ key }) => {
      if (!typing() && WAYS.test(key)) keyboard.value = true
    },
    { capture: true }
  )
  // Not as soon as the button goes down: the card then loses a line under the pointer, and with it
  // the button being pressed. A click made with a key counts no presses.
  useEventListener(
    window,
    'click',
    ({ detail, isTrusted }) => {
      if (isTrusted && detail > 0) keyboard.value = false
    },
    { capture: true }
  )
  return keyboard
}
