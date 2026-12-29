import {
  createBoardGuest,
  createBoardHost,
  parseInviteLink,
  type BoardGuest,
  type BoardInvite,
  type BoardRole,
  type SizeLimits
} from '@open-pencil/collab/hosting'
import { expectDefined } from '@open-pencil/test-support/assert'
import {
  createMemoryIntroducer,
  createMemoryPeerLinks
} from '@open-pencil/test-support/collab/memory-transport'

import { answerEndHosting } from '@/app/collab/hosting/end-prompt'
import { hostBoard, type HostedBoard } from '@/app/collab/hosting/host'
import { closeTab, createTab, getTabsSnapshot } from '@/app/tabs'

import { until } from './until'

/** Boards hosted by this app over a network in memory, and people who ask to join them. */
export function createHostedBoards() {
  const service = createMemoryIntroducer()
  const network = createMemoryPeerLinks()
  const services = () => ({ introducer: service.connect(), links: network.device() })
  const guests: BoardGuest[] = []

  return {
    service,
    services,
    guests,
    /** Hosts a new document with one card on it, with limits a test can reach if given. */
    async hostCard(role: BoardRole = 'edit', sizeLimits?: Partial<SizeLimits>) {
      const { store } = createTab()
      const card = store.graph.createNode('RECTANGLE', store.state.currentPageId, { name: 'Card' })
      const board = expectDefined(
        await hostBoard(store, services, (options) => createBoardHost({ ...options, sizeLimits })),
        'board'
      )
      board.host.setDefaultRole(role)
      board.host.setDoor(false)
      return { store, card, board }
    },
    /** Someone else's device that was let onto the board, which it has not opened yet. */
    async letIn(
      board: HostedBoard,
      name: string
    ): Promise<{ guest: BoardGuest; invite: BoardInvite }> {
      const found = parseInviteLink(board.host.state().link)
      if (found.kind !== 'invite') throw new Error('The host gave no usable link')
      const guest = createBoardGuest({ ...services(), invite: found.invite, name })
      guests.push(guest)
      await until(() => guest.state().phase === 'on-board')
      return { guest, invite: found.invite }
    },
    /** Ends every visit and closes every tab, with the boards hosted in them. */
    async close() {
      for (const guest of guests.splice(0)) guest.leave()
      for (const tab of getTabsSnapshot()) {
        const closing = closeTab(tab.id, 'discard')
        answerEndHosting(true)
        await closing
      }
    }
  }
}
