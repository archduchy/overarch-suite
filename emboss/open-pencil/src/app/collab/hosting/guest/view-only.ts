import { watch, type ShallowRef } from 'vue'

import type { BoardMembership } from '@open-pencil/collab/hosting'
import { messageStores } from '@open-pencil/vue/i18n'

import type { EditorStore } from '@/app/editor/active-store'
import { toast } from '@/app/shell/ui'

/**
 * Says the host changed what this person may do, and whether that undid what they were just doing;
 * it stays a while, as the panels change with it.
 */
export function announceRole(
  { role, hostName: host }: BoardMembership,
  wasEditUndone: boolean
): void {
  const messages = messageStores['collaboration/hosting'].get()
  if (wasEditUndone) {
    toast.warning(messages.nowViewOnlyUndone({ host }), undefined, { lasting: true })
    return
  }
  const text = role === 'view' ? messages.nowViewOnly({ host }) : messages.nowCanEdit({ host })
  toast.info(text, undefined, { lasting: true })
}

/**
 * Says why nothing happens the first time the person tries to edit a board they may only view, and
 * once more each time the host takes editing away again.
 */
export function explainViewOnly(
  store: EditorStore,
  me: Readonly<ShallowRef<BoardMembership>>
): void {
  let explained = false
  watch(
    () => me.value.role,
    () => (explained = false),
    { flush: 'sync' }
  )
  store.onEditorEvent('edit:refused', () => {
    if (explained || me.value.role !== 'view') return
    explained = true
    const messages = messageStores['collaboration/hosting'].get()
    toast.info(messages.viewOnlyHint({ host: me.value.hostName }), undefined, { lasting: true })
  })
}
