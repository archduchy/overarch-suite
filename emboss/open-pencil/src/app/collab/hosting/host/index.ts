import {
  computed,
  effectScope,
  ref,
  shallowReactive,
  shallowRef,
  watch,
  type ShallowRef
} from 'vue'

import type { RoomDraft } from '@open-pencil/collab'
import { createBoardHost, type BoardHost, type BoardHostState } from '@open-pencil/collab/hosting'
import { figFileValues } from '@open-pencil/core/io/formats/fig'
import { errorMessage } from '@open-pencil/std/errors'

import { setBoardStanding } from '@/app/collab/hosting/boards'
import { GUEST_COLORS, HOST_COLOR } from '@/app/collab/hosting/colors'
import { confirmEndHosting } from '@/app/collab/hosting/end-prompt'
import { keepOnePage } from '@/app/collab/hosting/host/last-page'
import { createBoardNews, type BoardNews } from '@/app/collab/hosting/host/news'
import { draftDocument } from '@/app/collab/hosting/host/pages'
import { outsideServices } from '@/app/collab/hosting/services'
import { useCollabIdentity } from '@/app/collab/identity'
import { closeRoom, openRoom, roomForStore } from '@/app/collab/rooms'
import { followDocumentComments } from '@/app/comments/document'
import { useActiveEditorStoreRef, type EditorStore } from '@/app/editor/active-store'
import { getTabForStore } from '@/app/tabs'

/** What hosting and joining reach other people with; tests put their own in its place. */
export type HostingServices = typeof outsideServices

/** A document hosted from this device. */
export interface HostedBoard {
  readonly store: EditorStore
  /** The controls: the door, roles, and the link. */
  readonly host: BoardHost
  readonly state: Readonly<ShallowRef<BoardHostState>>
  readonly news: BoardNews
  /** Stops telling guests about a name changed in the settings. */
  readonly stopNames: () => void
  /** Stops giving the document a page when its last one goes. */
  readonly stopPages: () => void
  /** Stops keeping pins where their layers were while another tab shows. */
  readonly stopPins: () => void
}

/** The document in front keeps its own pins; one behind it is kept in step here. */
function keepPins(store: EditorStore): () => void {
  const scope = effectScope(true)
  const isKept = ref(true)
  const inFront = useActiveEditorStoreRef()
  scope.run(() => {
    const behind = computed(() => (isKept.value && inFront.value !== store ? store : undefined))
    followDocumentComments(behind, () => undefined)
  })
  return () => {
    isKept.value = false
    scope.stop()
  }
}

const boards = shallowReactive(new Map<EditorStore, HostedBoard>())
/** The documents whose keys and link are being made. */
const starting = shallowReactive(new Set<EditorStore>())

export function hostedBoard(store: EditorStore): HostedBoard | undefined {
  return boards.get(store)
}

export function hostedBoards(): HostedBoard[] {
  return [...boards.values()]
}

export function isStartingToHost(store: EditorStore): boolean {
  return starting.has(store)
}

function openHostedRoom(store: EditorStore, host: BoardHost, draft: RoomDraft): void {
  const session = openRoom(
    {
      roomId: host.roomId,
      store,
      origin: 'shared',
      joinRoom: host.joinRoom,
      followFileName: true,
      draft,
      identity: { name: useCollabIdentity().name, color: HOST_COLOR }
    },
    () => {
      endHosting(store).catch(reportEnding)
    }
  )
  session.shareDocument()
}

/**
 * Puts a tab's document on a board others can join by its link. The first call that contacts
 * anything outside this device; a document already hosted stays as it is.
 */
export async function hostBoard(
  store: EditorStore,
  services: HostingServices = outsideServices,
  create: typeof createBoardHost = createBoardHost
): Promise<HostedBoard | null> {
  const existing = boards.get(store)
  if (existing || starting.has(store)) return existing ?? null
  starting.add(store)
  try {
    const { name } = useCollabIdentity()
    const host = await create({
      ...services(),
      name: name.value,
      file: figFileValues(() => store.graph),
      guestColors: GUEST_COLORS
    })
    const draft = await draftDocument(store).catch(async (error: unknown) => {
      await host.stop()
      throw error
    })
    // Closed while the keys were made: nobody has the link yet.
    if (!getTabForStore(store)) {
      await host.stop()
      return null
    }
    const state = shallowRef(host.state())
    const stopNames = watch(name, (next) => host.setName(next))
    const news = createBoardNews({
      makeRoom: () => {
        makeRoom(store).catch((error: unknown) => {
          console.warn('Making room on a board failed:', errorMessage(error))
        })
      }
    })
    const board: HostedBoard = {
      store,
      host,
      state,
      news,
      stopNames,
      stopPages: keepOnePage(store),
      stopPins: keepPins(store)
    }
    const follow = () => {
      state.value = host.state()
      if (boards.get(store) !== board) return
      setBoardStanding(store, {
        part: 'host',
        role: 'edit',
        guests: state.value.people.filter((person) => person.presence === 'here').length,
        keptByHost: false,
        mayKeepCopy: true
      })
    }
    boards.set(store, board)
    store.state.hosted = true
    host.onChange(follow)
    follow()
    host.onEvent(news.announce)
    openHostedRoom(store, host, draft)
    return board
  } finally {
    starting.delete(store)
  }
}

/** Ends hosting a document at once, telling its guests; the document stays open. */
async function endHosting(store: EditorStore): Promise<void> {
  const board = boards.get(store)
  if (!board) return
  boards.delete(store)
  store.state.hosted = false
  setBoardStanding(store, null)
  board.stopNames()
  board.stopPages()
  board.stopPins()
  const room = roomForStore(store)
  await board.host.stop()
  // Hosted again meanwhile, the document is in its new room.
  if (roomForStore(store) === room) closeRoom(store)
}

function reportEnding(error: unknown): void {
  console.warn('Hosting a board did not end cleanly:', errorMessage(error))
}

/** Stops hosting, asking first while people are on the board; false when the person kept it. */
export async function stopHosting(store: EditorStore): Promise<boolean> {
  if (!(await confirmEndHosting([store], 'stop'))) return false
  await endHosting(store)
  return true
}

/**
 * Runs `change`, which puts another document into a hosted tab, such as an earlier version. The
 * board stays open: its room closes meanwhile, and guests then take the new document whole.
 */
export async function whileBoardClosed<T>(
  store: EditorStore,
  change: () => Promise<T>
): Promise<T> {
  const board = boards.get(store)
  if (!board) return change()
  closeRoom(store)
  try {
    return await change()
  } finally {
    await reopenBoard(board)
  }
}

/** Opens a board's room anew with the document its tab shows, in place of one still open. */
async function openRoomAnew(board: HostedBoard): Promise<void> {
  const { store, host } = board
  const draft = await draftDocument(store)
  if (boards.get(store) === board && getTabForStore(store)) openHostedRoom(store, host, draft)
}

/** Opens a board's room again once its document has been replaced. */
async function reopenBoard(board: HostedBoard): Promise<void> {
  const { store } = board
  try {
    await openRoomAnew(board)
    // A tab that closed meanwhile was in no room that could end its board.
    if (!getTabForStore(store) && boards.get(store) === board) {
      endHosting(store).catch(reportEnding)
    }
  } catch (error) {
    // A page the host cannot load would take in nothing that others draw on it.
    if (boards.get(store) === board) endHosting(store).catch(reportEnding)
    throw error
  }
}

/** The boards whose new room is being made. */
const makingRoom = new WeakSet<HostedBoard>()

/**
 * Frees the room that a board's past changes take, by opening it again as it is now: guests load
 * it anew, by themselves. The host's document, its undo steps, and its comments stay as they are.
 */
export async function makeRoom(store: EditorStore): Promise<void> {
  const board = boards.get(store)
  // While a version is restored the room is closed, and it opens anew by itself.
  if (!board || makingRoom.has(board) || !roomForStore(store)) return
  makingRoom.add(board)
  try {
    // People go on drawing in the old room until the new one is ready, and in it if none is.
    await openRoomAnew(board)
  } finally {
    makingRoom.delete(board)
  }
  // The board tells how full it is a moment after it opened.
  const stop = board.host.onChange(() => {
    stop()
    if (boards.get(store) === board) board.news.roomMade(board.host.state().size.fullness)
  })
}

/** The page is going away: guests are told right away, as nothing can be waited for. */
export function endAllHosting(): void {
  for (const store of Array.from(boards.keys())) endHosting(store).catch(reportEnding)
}
