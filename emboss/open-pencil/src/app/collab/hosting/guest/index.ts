import { computed, shallowRef, type ShallowRef } from 'vue'

import {
  createGuestEditLimits,
  type BoardConnection,
  type BoardGuest,
  type BoardInvite,
  type BoardMembership,
  type GuestEnd,
  type HeldBack,
  type ReloadReason
} from '@open-pencil/collab/hosting'
import { figFileValues } from '@open-pencil/core/io/formats/fig'
import { holdShaderAddresses } from '@open-pencil/vue/canvas/surface'
import { messageStores } from '@open-pencil/vue/i18n'

import {
  cameFromOthers,
  markFromOthers,
  noteHeldBack,
  setBoardStanding
} from '@/app/collab/hosting/boards'
import { useCollabIdentity } from '@/app/collab/identity'
import { closeRoom, openRoom, roomForStore } from '@/app/collab/rooms'
import { openCapturedDocument } from '@/app/document/versions/actions'
import { closeVersionHistory } from '@/app/document/versions/history'
import { captureDocument } from '@/app/document/versions/session'
import type { EditorStore } from '@/app/editor/active-store'
import { createStoreMap } from '@/app/editor/store-map'
import { toast } from '@/app/shell/ui'
import { closeTab, createTab, getTabForStore } from '@/app/tabs'

import { fitOnArrival, rememberCopy, replaceEarlierCopies } from './arrival'
import { followRoom, whatStillWorks } from './room-news'
import { announceRole, explainViewOnly } from './view-only'

/** Someone else's board, open in a tab of this device. */
export interface JoinedBoard {
  readonly store: EditorStore
  readonly guest: BoardGuest
  /** The link it was joined by, to find the board when its link is opened again. */
  readonly invite: BoardInvite
  readonly me: Readonly<ShallowRef<BoardMembership>>
  readonly connection: Readonly<ShallowRef<BoardConnection>>
}

const boards = createStoreMap<JoinedBoard>()

/** Tabs that keep a copy of a board they are no longer on, and why, until that note is closed. */
const copies = createStoreMap<GuestEnd>()

holdShaderAddresses(cameFromOthers)

export function joinedBoard(store: EditorStore): JoinedBoard | undefined {
  return boards.get(store)
}

export function joinedBoards(): JoinedBoard[] {
  return boards.values()
}

export function boardCopyNote(store: EditorStore): GuestEnd | undefined {
  return copies.get(store)
}

export function dismissBoardCopyNote(store: EditorStore): void {
  copies.delete(store)
}

/** Whoever asked for this board, told when it ends without leaving a copy behind. */
type EndedWithoutCopy = (reason: GuestEnd, hostName: string) => void

function applyMembership(board: JoinedBoard): void {
  const { store, me, connection } = board
  setBoardStanding(store, {
    part: 'guest',
    role: me.value.role,
    guests: 0,
    keptByHost: connection.value === 'live',
    mayKeepCopy: me.value.mayKeepCopy
  })
}

/** Follows the guest's role; true when an edit it may no longer make was taken back. */
function applyRole({ store, me }: JoinedBoard): boolean {
  // An open history holds the document read-only and puts back what it found.
  closeVersionHistory(store)
  const mayOnlyView = me.value.role === 'view'
  store.setReadOnly(mayOnlyView)
  // Sent now, it would have the host turn it down and this board load again.
  return mayOnlyView && roomForStore(store)?.takeBackUnsent() === true
}

/** What went wrong and what still works takes a while to read. */
const LASTING = { lasting: true } as const

/** Says what this device took back out of an edit, as the board's host would refuse all of it. */
function reportHeldBack({ store, me }: JoinedBoard, what: ReadonlySet<HeldBack>): void {
  const messages = messageStores['collaboration/hosting'].get()
  if (what.has('links')) toast.warning(messages.heldBackLinks, undefined, LASTING)
  if (what.has('pictures')) toast.warning(messages.heldBackPictures, undefined, LASTING)
  if (what.has('too-large'))
    toast.warning(`${messages.heldBackTooLarge} ${whatStillWorks(me.value)}`, undefined, LASTING)
  if (what.has('comments')) toast.warning(messages.heldBackComments, undefined, LASTING)
  // A component from a library arrives all the same, only without turning its library on.
  if (what.size > 1 || !what.has('libraries')) noteHeldBack(store)
}

/** The boards whose document this device already had once, also while it is taken anew. */
const received = new WeakSet<JoinedBoard>()

/** Joins the room the board travels in; `reopened` when the tab shows a copy the host replaces. */
function openBoardRoom(board: JoinedBoard, reopened: boolean): void {
  const { store, guest, me } = board
  openRoom(
    {
      roomId: guest.roomId,
      store,
      origin: 'joined',
      joinRoom: guest.joinRoom,
      // Comments signed with any other name than the one the host gave are refused.
      identity: {
        name: computed(() => me.value.name),
        color: computed(() => me.value.color ?? useCollabIdentity().color)
      },
      holdsDocument: reopened,
      limits: createGuestEditLimits({
        author: () => me.value.name,
        file: figFileValues(() => store.graph),
        room: guest.roomLeft,
        onHeldBack: (what) => reportHeldBack(board, what)
      })
    },
    () => {
      forget(store)
      guest.leave()
    }
  )
}

function forget(store: EditorStore): void {
  boards.delete(store)
  setBoardStanding(store, null)
}

/** Takes the host's copy in place of this one, which the host did not accept as it is. */
async function reload(board: JoinedBoard, reason: ReloadReason): Promise<void> {
  const { store, guest, me } = board
  const messages = messageStores['collaboration/hosting'].get()
  const documentName = store.state.documentName
  received.add(board)
  // Out of the room the tab still shows this device's own version, until the host's replaces it.
  closeRoom(store)
  let mine: Uint8Array | null = null
  if (me.value.mayKeepCopy) {
    mine = await captureDocument(store).catch((error: unknown) => {
      console.warn('Could not keep a copy of a board before reloading it:', error)
      return null
    })
  }
  if (boards.get(store) !== board || guest.state().phase !== 'on-board') return
  // A tab that closed meanwhile was in no room that could end the visit.
  if (!getTabForStore(store)) {
    forget(store)
    guest.leave()
    return
  }
  openBoardRoom(board, true)
  // Whatever the reason, edits made here may be in no other copy.
  const bytes = mine
  const keep = bytes
    ? {
        label: messages.keepMyVersion,
        run: (id: number) => {
          toast.remove(id)
          void openCapturedDocument(bytes, documentName).then(markFromOthers)
        }
      }
    : undefined
  if (reason === 'edit-refused') toast.warning(messages.reloadedRefused, keep, LASTING)
  else if (reason === 'too-large')
    toast.warning(`${messages.reloadedTooLarge} ${whatStillWorks(me.value)}`, keep, LASTING)
  else if (reason === 'view-only') toast.warning(messages.reloadedViewOnly, keep, LASTING)
  else toast.info(messages.reloadedReplaced({ host: me.value.hostName }), keep, LASTING)
}

/** The visit is over: the tab becomes an ordinary document, or closes when nothing may stay. */
function end(board: JoinedBoard, reason: GuestEnd, onEnded: EndedWithoutCopy): void {
  const { store, me } = board
  if (boards.get(store) !== board) return
  forget(store)
  const tab = getTabForStore(store)
  const arrived = received.has(board) || roomForStore(store)?.hasDocument.value === true
  closeRoom(store)
  if (!tab) return
  closeVersionHistory(store)
  store.setReadOnly(false)
  if (me.value.mayKeepCopy && arrived) {
    copies.set(store, reason)
    // The copy is in no file yet, so closing the tab asks about it.
    store.markDocumentChanged()
    // What the host did not get, as while it was offline, is in this copy alone.
    if (board.connection.value === 'live') rememberCopy(store, board.invite)
    return
  }
  const { hostName } = me.value
  // Said once the tab is gone: leaving a tab closes the dialogs that are open.
  void closeTab(tab.id, 'discard')
    .catch((error: unknown) => {
      console.warn('The tab of a board that is over could not be closed:', error)
      toast.error(messageStores.diagnostics.get().somethingWentWrong)
    })
    .finally(() => {
      if (reason !== 'left') onEnded(reason, hostName)
    })
}

/** Opens the board a guest was just let onto, in a tab of its own, and keeps it in step. */
export function openGuestBoard(
  guest: BoardGuest,
  invite: BoardInvite,
  onEnded: EndedWithoutCopy
): JoinedBoard | null {
  const first = guest.state()
  if (first.phase !== 'on-board') return null
  const { store } = createTab()
  store.state.documentName = messageStores['collaboration/hosting']
    .get()
    .boardOf({ host: first.me.hostName })
  const me = shallowRef(first.me)
  const connection = shallowRef(first.connection)
  const board: JoinedBoard = { store, guest, invite, me, connection }
  boards.set(store, board)
  applyMembership(board)
  applyRole(board)
  fitOnArrival(store)
  openBoardRoom(board, false)
  explainViewOnly(store, me)
  // A host who no longer lets guests keep a copy does not take back the one they have.
  if (first.me.mayKeepCopy) replaceEarlierCopies(store, invite)

  const roomChanged = followRoom(guest)
  guest.onChange(() => {
    const state = guest.state()
    if (state.phase === 'over') {
      end(board, state.reason, onEnded)
      return
    }
    if (state.phase !== 'on-board' || boards.get(store) !== board) return
    const { role } = me.value
    me.value = state.me
    connection.value = state.connection
    applyMembership(board)
    roomChanged()
    if (role === state.me.role) return
    announceRole(state.me, applyRole(board))
  })
  guest.onReload((reason) => {
    if (boards.get(store) !== board) return
    reload(board, reason).catch((error: unknown) => {
      console.warn('Reloading a board failed:', error)
    })
  })
  return board
}

/** Leaves a board; the tab keeps a copy where its host allows one, and closes otherwise. */
export function leaveBoard(store: EditorStore): void {
  boards.get(store)?.guest.leave()
}

/** The page is going away: the hosts are told, so they see this person leave at once. */
export function leaveAllBoards(): void {
  for (const { guest } of joinedBoards()) guest.leave()
}
