import { computed, shallowRef } from 'vue'
import type { ShallowRef } from 'vue'

import type { BoardRole } from '@open-pencil/collab/hosting'

import { behindStandIn } from '@/app/editor/active-store'

/** How an open document takes part in a board: as the one hosted here, or as someone's guest. */
export interface BoardStanding {
  readonly part: 'host' | 'guest'
  readonly role: BoardRole
  /** The guests connected to a hosted board, who are cut off when it closes. */
  readonly guests: number
  /** Whether the host has everything in this copy, so closing it loses nothing. */
  readonly keptByHost: boolean
  /** Whether this device may keep the document beyond the visit. */
  readonly mayKeepCopy: boolean
}

/**
 * The documents that are on a board, by their editor store. Kept apart from hosting itself, which
 * needs the tabs and the network, so that fonts, tools, and closing can ask without either.
 */
const boards = new WeakMap<object, ShallowRef<BoardStanding | undefined>>()
const open = shallowRef(0)
function entry(store: object) {
  let held = boards.get(store)
  if (!held) boards.set(store, (held = shallowRef<BoardStanding | undefined>()))
  return held
}

/** Where the document stands; the stand-in that follows the active tab answers for that tab. */
export function boardStanding(store: object): BoardStanding | undefined {
  return entry(behindStandIn(store)).value
}

/** The documents that ever were someone else's board, also as the copy kept of one. */
const fromOthers = new WeakSet<object>()

export function markFromOthers(store: object): void {
  fromOthers.add(store)
}

export function setBoardStanding(store: object, standing: BoardStanding | null): void {
  if (standing?.part === 'guest') markFromOthers(store)
  const held = entry(store)
  open.value += Number(!!standing) - Number(!!held.value)
  held.value = standing ?? undefined
}

/** Whether any document is open with other people, whose edits can name fonts and files. */
export const anyBoardOpen = computed(() => open.value > 0)

/** Whether the document is someone else's board that this device may only look at. */
export function isViewOnlyBoard(store: object): boolean {
  return boardStanding(store)?.role === 'view'
}

/** Whether the document is someone else's board, whose host refuses some kinds of edit. */
export function isGuestBoard(store: object): boolean {
  return boardStanding(store)?.part === 'guest'
}

/**
 * Whether the document came from someone else's board, now or before. Nothing checked what its host
 * put in it, so it opens and loads no address by itself.
 */
export function cameFromOthers(store: object): boolean {
  return fromOthers.has(behindStandIn(store))
}

/** The documents whose prototype an agent's tool started or moved, until the person starts it. */
const playedByTool = new WeakSet<object>()

/** Notes who started or moved the document's playing prototype last: a tool, or the person. */
export function notePlayedBy(store: object, player: 'tool' | 'person'): void {
  if (player === 'tool') playedByTool.add(behindStandIn(store))
  else playedByTool.delete(behindStandIn(store))
}

/**
 * Whether a playing prototype may open an address now; `asked` when someone pressed for it. By
 * itself, as after a delay, one opens only in the person's own document that is on no board, in a
 * play they started: a guest could have put it there, and a tool could have played up to it.
 */
export function mayFollowLink(store: object, asked: boolean): boolean {
  if (asked) return true
  const own = !cameFromOthers(store) && !boardStanding(store)
  return own && !playedByTool.has(behindStandIn(store))
}

/** How often this device took back what a board's host would refuse, by document. */
const heldBack = new WeakMap<object, number>()

export function noteHeldBack(store: object): void {
  heldBack.set(behindStandIn(store), heldBackEdits(store) + 1)
}

export function heldBackEdits(store: object): number {
  return heldBack.get(behindStandIn(store)) ?? 0
}

const senders = new WeakMap<object, () => void>()

/** Names how the document's room gets edits that wait a moment to be sent, as drags do. */
export function noteEditSender(store: object, send: () => void): void {
  senders.set(store, send)
}

/** Lets go of a closed room's sender, which holds the room and all of its document. */
export function forgetEditSender(store: object, send: () => void): void {
  if (senders.get(store) === send) senders.delete(store)
}

/** `heldBackEdits` once every edit so far has been sent, which is when it is looked at. */
export function heldBackOnceSent(store: object): number {
  senders.get(behindStandIn(store))?.()
  return heldBackEdits(store)
}

/** What an agent is told when its edit holds something a guest may not change. */
export const HELD_BACK =
  'This is someone else’s board, whose host does not take this from a guest: links that open a ' +
  'new address, shaders loading from a new address, pictures over 100 MB or 16,384 px a side, ' +
  'new layers or pictures the board has no room left for, removing the last page, and editing or ' +
  'deleting other people’s comments. So this call is not done: look at what is there before ' +
  'trying again. On a full board, deleting and small changes still work.'

/** What an agent is told when it tries to change a board this device may only look at. */
export const VIEW_ONLY_BOARD =
  'This board is view only: its host lets this person look at it, not change it.'

/** Whether closing the document needs no question about saving: the host has it, or keeps it. */
export function closesWithoutSaving(store: object): boolean {
  const standing = boardStanding(store)
  return standing?.part === 'guest' && (standing.keptByHost || !standing.mayKeepCopy)
}

/** Whether copies of the document may stay on this device, such as its automatic versions. */
export function mayKeepCopies(store: object): boolean {
  return boardStanding(store)?.mayKeepCopy ?? true
}

/** Everyone who would be cut off if these documents closed. */
export function guestsOn(stores: readonly object[]): number {
  return stores.reduce<number>((sum, store) => sum + (boardStanding(store)?.guests ?? 0), 0)
}
