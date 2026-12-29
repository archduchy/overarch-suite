import { COLLAB_ACTIONS } from '#collab/room/protocol'
import * as Y from 'yjs'

import type { RoomAction } from '../wire/messages'

/** How long steps of a variable wait to go to an app of before 1.3 together. */
const TOGETHER_MS = 500
/**
 * How long such an app waits for the board anew once it has had it often, as edits were turned
 * down. It then opens the board as often as `HOST_LIMITS.syncsPerSecond` lets anyone.
 */
const ANEW_MS = 6000
/** How long after someone else's step of a variable such an app may still be answering it. */
const ANSWERING_MS = 30_000

type Send<Guest> = (guest: Guest, action: RoomAction, data: Uint8Array, from: string) => void

interface Steps {
  sentAt: number
  from: string
  waiting: Uint8Array[]
  timer: ReturnType<typeof setTimeout> | undefined
}

/**
 * Spares the board what apps of before 1.3 make of other people's drags. When a variable changes,
 * each of them writes what every layer has from it into the document, as an edit of the person who
 * only watches. So the steps of a drag go to them a few at a time, which they answer once; and one
 * of them that finds the board full by that is not taken for someone who keeps sending too much.
 */
export function createOlderApps<
  Guest extends { readonly id: string; readonly takesLargeBoards: boolean }
>(sendNow: Send<Guest>) {
  const steps = new Map<Guest, Steps>()
  const reopening = new Map<Guest, ReturnType<typeof setTimeout>>()
  /** When each guest, by id, was last sent a step of a variable that someone else changed. */
  const steppedAt = new Map<string, number>()
  let isVariableStep = false

  function flush(guest: Guest) {
    const held = steps.get(guest)
    if (!held || held.waiting.length === 0) return
    clearTimeout(held.timer)
    const waiting = held.waiting.splice(0)
    held.sentAt = performance.now()
    const update = waiting.length === 1 ? waiting[0] : Y.mergeUpdatesV2(waiting)
    sendNow(guest, COLLAB_ACTIONS.yjsUpdate, update, held.from)
  }

  /** Sends a guest a change now, or with those that come soon after. */
  function sendUpdate(guest: Guest, update: Uint8Array, from: string) {
    if (isVariableStep) steppedAt.set(guest.id, performance.now())
    const held = steps.get(guest) ?? { sentAt: -Infinity, from, waiting: [], timer: undefined }
    steps.set(guest, held)
    if (held.from !== from) flush(guest)
    held.from = from
    const wait = held.sentAt + TOGETHER_MS - performance.now()
    if (held.waiting.length === 0) {
      if (!isVariableStep || wait <= 0) {
        if (isVariableStep) held.sentAt = performance.now()
        sendNow(guest, COLLAB_ACTIONS.yjsUpdate, update, from)
        return
      }
      held.timer = setTimeout(() => flush(guest), wait)
    }
    held.waiting.push(update)
  }

  return {
    /** Hears of each change to the document, before it is sent to anyone. */
    changed({ doc, changedParentTypes }: Y.Transaction) {
      isVariableStep = [...changedParentTypes.keys()].some(
        (type) => type === doc.share.get('variables')
      )
    },
    /** Sends a guest of any version a message, after all that is to come before it. */
    send(guest: Guest, action: RoomAction, data: Uint8Array, from = '') {
      if (!guest.takesLargeBoards && action === COLLAB_ACTIONS.yjsUpdate) {
        sendUpdate(guest, data, from)
        return
      }
      if (action !== COLLAB_ACTIONS.awareness) flush(guest)
      sendNow(guest, action, data, from)
    },
    /** Whether what a guest's app sends may be its answer to a variable someone else changes. */
    mayAnswer(guest: Guest): boolean {
      if (guest.takesLargeBoards) return false
      return performance.now() - (steppedAt.get(guest.id) ?? -Infinity) < ANSWERING_MS
    },
    /** Has a guest open the board anew, though not at once. */
    reopenLater(guest: Guest, reopen: () => void) {
      clearTimeout(reopening.get(guest))
      const reopenNow = () => {
        reopening.delete(guest)
        reopen()
      }
      reopening.set(guest, setTimeout(reopenNow, ANEW_MS))
    },
    /** Forgets a guest's copy of the board, which it closed. */
    closed(guest: Guest) {
      clearTimeout(steps.get(guest)?.timer)
      steps.delete(guest)
      clearTimeout(reopening.get(guest))
      reopening.delete(guest)
    },
    stop() {
      for (const { timer } of steps.values()) clearTimeout(timer)
      for (const timer of reopening.values()) clearTimeout(timer)
      steps.clear()
      reopening.clear()
      steppedAt.clear()
    }
  }
}
