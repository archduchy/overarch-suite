import { RUNS_HIDDEN } from '@/app/automation/mcp/local-app'
import { boardStanding } from '@/app/collab/hosting/boards'
import { leaveBoard } from '@/app/collab/hosting/guest'
import { hostedBoard, isStartingToHost, stopHosting } from '@/app/collab/hosting/host'
import { openJoinDialog } from '@/app/collab/hosting/join'
import { sharePanelOpen } from '@/app/collab/share-panel'
import type { EditorStore } from '@/app/editor/active-store'
import { switchTab } from '@/app/tabs'

import type { AppToolHandler } from './types'
import { NO_WINDOW } from './window'

/** How the document takes part. Never its link: giving that out is the person's to do. */
function status(store: EditorStore) {
  const standing = boardStanding(store)
  if (!standing) return { board: isStartingToHost(store) ? 'starting' : 'none' }
  if (standing.part === 'host') return { board: 'shared from here', guests: standing.guests }
  return {
    board: 'joined',
    may: standing.role,
    leaving: standing.mayKeepCopy ? 'keeps a copy open' : 'closes it'
  }
}

/** Stops sharing; with guests on the board the window asks the person first, in their own time. */
export async function stopSharing(store: EditorStore, hidden: boolean = RUNS_HIDDEN) {
  if (!hostedBoard(store)) throw new Error('This document is not shared from here')
  const guests = boardStanding(store)?.guests ?? 0
  if (guests === 0) return { stopped: await stopHosting(store) }
  if (hidden) throw new Error(`People are on the board, so the person has to agree. ${NO_WINDOW}`)
  stopHosting(store).catch((error: unknown) => console.warn('Stopping a board failed:', error))
  return { stopped: false, guests, note: 'People are on the board, so the window asks the person.' }
}

export const board: AppToolHandler<'board'> = async ({ store, documentId }, { action }) => {
  if (action === 'show_share_panel') {
    switchTab(documentId)
    store.state.showUI = true
    sharePanelOpen.value = true
    return { shown: 'The Share panel is open; the person starts sharing and gives out the link.' }
  }
  if (action === 'show_join') {
    openJoinDialog()
    return { shown: 'The window asks for a board link; the person pastes it and joins.' }
  }
  if (action === 'leave') {
    if (boardStanding(store)?.part !== 'guest') throw new Error('This document is no joined board')
    const { leaving } = status(store)
    leaveBoard(store)
    return { left: true, document: leaving }
  }
  if (action === 'stop_sharing') return stopSharing(store)
  return status(store)
}
