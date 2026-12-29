import type {
  BoardGuest,
  BoardMembership,
  GuestBoardRoom,
  GuestState,
  ReloadReason
} from '@open-pencil/collab/hosting'
import { createMemoryRooms } from '@open-pencil/test-support/collab/memory-transport'

/** A visit whose states the test says, in a room of its own. */
export interface ScriptedGuest extends BoardGuest {
  say(state: GuestState): void
  askToReload(reason: ReloadReason): void
  /** Says how much room the board has, as its host does. */
  sayRoom(room: GuestBoardRoom): void
  /** The rooms its board travels through, where a test's host can join with the same ID. */
  readonly rooms: ReturnType<typeof createMemoryRooms>
  readonly left: () => boolean
}

export const ANA: BoardMembership = {
  id: 'ana',
  name: 'Ana',
  role: 'edit',
  mayKeepCopy: true,
  hostName: 'Dana'
}

export function scriptedGuest(first: GuestState = { phase: 'reaching' }): ScriptedGuest {
  const rooms = createMemoryRooms()
  const changes = new Set<() => void>()
  const reloads = new Set<(reason: ReloadReason) => void>()
  let state = first
  let room: GuestBoardRoom | null = null
  let left = false
  const changed = () => {
    for (const change of changes) change()
  }
  function say(next: GuestState) {
    state = next
    changed()
  }
  return {
    roomId: 'board-under-test',
    rooms,
    joinRoom: rooms.join,
    state: () => state,
    room: () => room,
    roomLeft: {
      left: () => room?.left ?? null,
      spend(bytes) {
        if (room) room = { ...room, left: room.left - bytes }
      }
    },
    onChange(handler) {
      changes.add(handler)
      return () => changes.delete(handler)
    },
    onReload(handler) {
      reloads.add(handler)
      return () => reloads.delete(handler)
    },
    say,
    sayRoom(next) {
      room = next
      changed()
    },
    askToReload(reason) {
      for (const reload of reloads) reload(reason)
    },
    left: () => left,
    leave() {
      if (left) return
      left = true
      if (state.phase === 'over') return
      say({ phase: 'over', reason: 'left', me: state.phase === 'on-board' ? state.me : null })
    }
  }
}
