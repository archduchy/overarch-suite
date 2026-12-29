import { shallowRef } from 'vue'

import {
  createBoardGuest,
  findInviteLink,
  formatInviteLink,
  parseInviteLink,
  type BoardGuest,
  type BoardInvite,
  type FoundInvite,
  type GuestEnd,
  type GuestState
} from '@open-pencil/collab/hosting'

import { postponeAIWelcome } from '@/app/ai/models/settings/onboarding/dialog'
import { useCollabIdentity } from '@/app/collab/identity'
import type { EditorStore } from '@/app/editor/active-store'
import { getTabForStore, switchTab } from '@/app/tabs'

import { joinedBoards, openGuestBoard } from './guest'
import { hostedBoards, type HostingServices } from './host'
import { outsideServices } from './services'

/** Where joining a board stands, from pasting its link until it opens in a tab of its own. */
export type JoinStep =
  /** `problem` says why the last link given leads nowhere. */
  | { readonly step: 'paste'; readonly problem: JoinProblem | null }
  /** A link was given and nothing has been contacted: only the person's yes goes further. */
  | { readonly step: 'confirm'; readonly invite: BoardInvite }
  | { readonly step: 'joining'; readonly invite: BoardInvite; readonly state: GuestState }
  /** A board that was open is over and left no copy behind. */
  | { readonly step: 'ended'; readonly reason: GuestEnd; readonly hostName: string }

/** Why a text leads to no board to join. */
export type JoinProblem = 'none' | 'damaged' | 'newer' | 'older' | 'own'

/** The dialog's step, or null while it is closed. */
export const joinStep = shallowRef<JoinStep | null>(null)

let guest: BoardGuest | null = null

/** Gives up a visit that has not reached the board yet. */
function abandon(): void {
  const waiting = guest
  guest = null
  waiting?.leave()
}

export function openJoinDialog(): void {
  if (joinStep.value) return
  joinStep.value = { step: 'paste', problem: null }
}

export function closeJoinDialog(): void {
  joinStep.value = null
  abandon()
}

function showBoard(store: EditorStore): void {
  const tab = getTabForStore(store)
  if (tab) switchTab(tab.id)
  closeJoinDialog()
}

/**
 * Asks whether to join the board of an invite, in place of whatever was asked before. The board
 * that is open already comes to the front instead; the one hosted here cannot be joined.
 */
function proposeJoin(found: FoundInvite): JoinProblem | null {
  if (found.kind === 'none' || found.kind === 'damaged') return found.kind
  if (found.kind === 'other-version') return found.newer ? 'newer' : 'older'
  const link = formatInviteLink(found.invite)
  if (hostedBoards().some(({ state }) => state.value.link === link)) return 'own'
  const open = joinedBoards().find(({ invite }) => formatInviteLink(invite) === link)
  if (open) {
    showBoard(open.store)
    return null
  }
  abandon()
  joinStep.value = { step: 'confirm', invite: found.invite }
  return null
}

/** Takes a pasted text, which may say more than the link; the dialog says when it has none. */
export function submitJoinText(text: string): void {
  const problem = proposeJoin(findInviteLink(text))
  if (problem) joinStep.value = { step: 'paste', problem }
}

/** The pasted text is being changed, so what was wrong with it no longer holds. */
export function forgetJoinProblem(): void {
  if (joinStep.value?.step === 'paste') joinStep.value = { step: 'paste', problem: null }
}

/** Whether the dialog asks about a board, or a visit is on its way to one. */
function isDeciding(): boolean {
  const current = joinStep.value
  if (current?.step === 'joining') return current.state.phase !== 'over'
  return current?.step === 'confirm'
}

/**
 * Takes a link that was clicked outside the app. One that comes while another is being decided
 * changes nothing: the person would say yes to a board they were not asked about.
 */
export function proposeClickedLink(link: string): void {
  if (isDeciding()) return
  const problem = proposeJoin(parseInviteLink(link))
  if (!problem) return
  abandon()
  joinStep.value = { step: 'paste', problem }
}

/**
 * Asks for the host of the board the person agreed to join, and opens the board once let in. The
 * first call that contacts anything outside this device; trying again starts over with it.
 */
export function joinBoard(
  services: HostingServices = outsideServices,
  create: typeof createBoardGuest = createBoardGuest
): void {
  const current = joinStep.value
  if (current?.step !== 'confirm' && current?.step !== 'joining') return
  abandon()
  const { invite } = current
  const visit = create({ ...services(), invite, name: useCollabIdentity().name.value })
  guest = visit
  const follow = () => {
    // Closed, tried again, or on the board, which its own tab follows from then on.
    if (guest !== visit) return
    const state = visit.state()
    if (state.phase !== 'on-board') {
      joinStep.value = { step: 'joining', invite, state }
      return
    }
    guest = null
    // Someone who came for this board sees it, and not a welcome over it.
    postponeAIWelcome()
    joinStep.value = null
    openGuestBoard(visit, invite, (reason, hostName) => {
      joinStep.value ??= { step: 'ended', reason, hostName }
    })
  }
  visit.onChange(follow)
  follow()
}

/** The ends after which another try may go better. */
const RETRYABLE: ReadonlySet<GuestEnd> = new Set<GuestEnd>([
  'declined',
  'version',
  'too-large',
  'full',
  'no-connection',
  'ended'
])

export function canTryAgain(reason: GuestEnd): boolean {
  return RETRYABLE.has(reason)
}
