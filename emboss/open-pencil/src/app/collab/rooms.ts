import { computed, shallowRef, watch } from 'vue'

import type { JoinCollabRoom, RoomImageStore } from '@open-pencil/collab'

import {
  openRoomSession,
  type RoomIdentity,
  type RoomSession,
  type RoomSessionOptions
} from '@/app/collab/session'
import type { EditorStore } from '@/app/editor/active-store'
import { activeTab, allTabs, getTabForStore } from '@/app/tabs'

/**
 * Rooms by tab. A room is a document other people have open too: a board hosted from this device,
 * someone else's that this one joined, or a document its server keeps. Every tab keeps its own
 * session, so several can be live at once and keep syncing in the background.
 */
interface OpenRoom {
  readonly session: RoomSession
  /** Ends what the room runs on, once its tab closed and before the session is disposed. */
  readonly onTabClosed?: () => void
}

const rooms = shallowRef<readonly OpenRoom[]>([])

export const activeRoom = computed(() => {
  const store = activeTab.value?.store
  return store ? roomForStore(store) : undefined
})

export function roomForStore(store: EditorStore): RoomSession | undefined {
  return rooms.value.find(({ session }) => session.store === store)?.session
}

/** Opens a room in a tab, in place of one the tab was in. */
export function openRoom(options: RoomSessionOptions, onTabClosed?: () => void): RoomSession {
  closeRoom(options.store)
  const session = openRoomSession(options)
  rooms.value = [...rooms.value, { session, onTabClosed }]
  return session
}

/** Takes a tab out of its room; the document stays as it is. */
export function closeRoom(store: EditorStore): void {
  const session = roomForStore(store)
  if (!session) return
  session.dispose()
  rooms.value = rooms.value.filter((room) => room.session !== session)
}

/**
 * Puts a tab's stored document into its server's room. The tab stays that document; what the room
 * already holds arrives through the connection, and an empty room is seeded by whoever asks. The
 * tab is the device's own identity there unless the server names it.
 */
export function openDocumentRoom(
  store: EditorStore,
  roomId: string,
  transport: JoinCollabRoom,
  identity?: RoomIdentity,
  images?: RoomImageStore
): RoomSession {
  const existing = roomForStore(store)
  if (existing?.roomId === roomId) return existing
  return openRoom({
    roomId,
    store,
    origin: 'shared',
    joinRoom: transport,
    holdsDocument: true,
    identity,
    images,
    // The document's server keeps its comments, and every tab fetches them from there.
    commentsOnServer: true
  })
}

// A closed tab takes its room with it.
watch(allTabs, () => {
  for (const { session, onTabClosed } of rooms.value) {
    if (getTabForStore(session.store)) continue
    onTabClosed?.()
    closeRoom(session.store)
  }
})
