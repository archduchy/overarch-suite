import { createBoardHost } from '@open-pencil/collab/hosting'

import type { BoardTestHooks } from '@/app/browser-bridge'
import { getActiveEditorStore } from '@/app/editor/active-store'

import { hostBoard } from './host'
import { joinBoard, submitJoinText } from './join'
import { outsideServices } from './services'

/** What browser tests start and join boards with; only their build exposes it. */
export const boardTestHooks: BoardTestHooks = {
  async host(sizeLimits) {
    const board = await hostBoard(getActiveEditorStore(), outsideServices, (options) =>
      createBoardHost({ ...options, sizeLimits })
    )
    if (!board) throw new Error('The board was not hosted')
    board.host.setDoor(false)
    return board.host.state().link
  },
  join(link) {
    submitJoinText(link)
    joinBoard()
  }
}
