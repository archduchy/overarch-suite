import { computed } from 'vue'

import { showsRoomDocument } from '@open-pencil/collab'

import {
  boardCopyNote,
  dismissBoardCopyNote,
  joinedBoard,
  leaveBoard
} from '@/app/collab/hosting/guest'
import { roomForStore } from '@/app/collab/rooms'
import type { EditorStore } from '@/app/editor/active-store'

import type { BoardNoticeState } from './notice'

/**
 * What a tab shows over its canvas, or instead of it, when its document is someone else's board.
 * It follows that document rather than the tab in front: an editor kept in the back would swap its
 * panels for the screen of the board in front, and panels made in the back count as shown.
 */
export function useBoardTab(store: EditorStore) {
  const joined = computed(() => joinedBoard(store))
  /** Whether the board has yet to arrive, so its screen shows instead of the editor. */
  const pending = computed(() => {
    const status = joined.value && roomForStore(store)?.status.value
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
    const reason = boardCopyNote(store)
    return reason ? { kind: 'copy', reason } : null
  })

  function leave() {
    leaveBoard(store)
  }

  function dismiss() {
    dismissBoardCopyNote(store)
  }

  return { pending, hostName, connection, notice, leave, dismiss }
}
