import { computed } from 'vue'

import { showsRoomDocument } from '@open-pencil/collab'

import {
  boardCopyNote,
  dismissBoardCopyNote,
  joinedBoard,
  leaveBoard
} from '@/app/collab/hosting/guest'
import { activeRoom } from '@/app/collab/rooms'
import { activeTab } from '@/app/tabs'

import type { BoardNoticeState } from './notice'

/** What the active tab shows over its canvas, or instead of it, when it is someone else's board. */
export function useBoardTab() {
  const store = computed(() => activeTab.value?.store ?? null)
  const joined = computed(() => (store.value ? joinedBoard(store.value) : undefined))
  /** Whether the board has yet to arrive, so its screen shows instead of the editor. */
  const pending = computed(() => {
    const status = joined.value && activeRoom.value?.status.value
    return Boolean(status && !showsRoomDocument(status))
  })
  const hostName = computed(() => joined.value?.me.value.hostName ?? '')
  const connection = computed(() => joined.value?.connection.value ?? 'live')
  const notice = computed<BoardNoticeState | null>(() => {
    const board = joined.value
    if (board) {
      const { hostName: host, mayKeepCopy } = board.me.value
      if (connection.value === 'live') return null
      return { kind: 'connection', connection: connection.value, hostName: host, mayKeepCopy }
    }
    const reason = store.value ? boardCopyNote(store.value) : undefined
    return reason ? { kind: 'copy', reason } : null
  })

  function leave() {
    if (store.value) leaveBoard(store.value)
  }

  function dismiss() {
    if (store.value) dismissBoardCopyNote(store.value)
  }

  return { pending, hostName, connection, notice, leave, dismiss }
}
