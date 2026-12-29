import type { JoinCollabRoom } from '#collab/room/transport'

import type { Color } from '@open-pencil/scene-graph/primitives'

import type { Introducer, PeerLinks } from '../connection'
import type { BoardInvite } from '../link'
import type { FullReason } from '../size/budget'
import type { BoardRole, HostingTiming } from '../types'
import type { GuestRoomLeft } from './size'

/** Why a guest is not, or no longer, on a board. */
export type GuestEnd =
  /** The host did not let this guest in. */
  | 'declined'
  /** The host took this guest off the board. */
  | 'removed'
  /** The host stopped hosting. */
  | 'ended'
  /** The host made a new link, so this one no longer works. */
  | 'replaced'
  /** Host and guest run versions of the app that do not understand each other. */
  | 'version'
  /** As many people are on the board, or waiting, as it takes. */
  | 'full'
  /** The host answered, but no direct connection could be made, as behind strict routers. */
  | 'no-connection'
  /** This guest sent more than a board takes, or kept sending what it refuses. */
  | 'limits'
  /** The board is larger than this app can open. */
  | 'too-large'
  /** This guest left. */
  | 'left'

/** What a guest is told about the board once let in. */
export interface BoardMembership {
  /** This guest's own ID on the board. */
  readonly id: string
  /** This guest's name as everyone sees it, which the host may have made unlike the others'. */
  readonly name: string
  readonly role: BoardRole
  /** Whether the host lets guests keep a copy when they leave or hosting ends. */
  readonly mayKeepCopy: boolean
  readonly hostName: string
  /** The color everyone sees this guest in; none when the host hands out no colors. */
  readonly color?: Color
}

/** Where a guest stands with the connection once it is on the board. */
export type BoardConnection =
  | 'live'
  /** The connection dropped and is being made again; edits go on and are sent afterwards. */
  | 'reconnecting'
  /** It has been gone a while. Tries go on, further apart. */
  | 'host-offline'

export type GuestState =
  /** Contacting the introduction service. */
  | { readonly phase: 'reaching' }
  /** The introduction service has not answered for a while; tries go on. */
  | { readonly phase: 'unreachable' }
  /** The service was reached and nobody answers at this link: the host is not hosting now. */
  | { readonly phase: 'waiting-for-host' }
  /** The host answered and the two are connecting. */
  | { readonly phase: 'connecting' }
  /** Connected; the host has been asked to let this guest in. */
  | { readonly phase: 'at-the-door' }
  | {
      readonly phase: 'on-board'
      readonly me: BoardMembership
      readonly connection: BoardConnection
    }
  /** Final: a new try is a new `BoardGuest`. */
  | {
      readonly phase: 'over'
      readonly reason: GuestEnd
      /** Who this guest was on the board, or null when it never got in. */
      readonly me: BoardMembership | null
    }

/** Why a guest has to take the board from the host again. */
export type ReloadReason =
  /** The host refused an edit this guest made. */
  | 'edit-refused'
  /** The board has no room for an edit this guest made. */
  | 'too-large'
  /** Edits were sent, or made offline, that this guest is no longer allowed to make. */
  | 'view-only'
  /** The host put another document in the board, as when it restores an earlier version. */
  | 'board-replaced'

/** How full a board is, as its host last said. */
export interface GuestBoardRoom {
  /** The bytes of the host's memory this guest can still fill, small edits aside. */
  readonly left: number
  /** 1 is as full as guests can make the board. */
  readonly fullness: number
  /** The part this guest has used of what one person may add. */
  readonly share: number
}

export interface BoardGuestOptions {
  invite: BoardInvite
  introducer: Introducer
  links: PeerLinks
  /** The name this guest asks to be known by; cleaned and shortened to `MAX_PERSON_NAME`. */
  name: string
  timing?: Partial<HostingTiming>
  report?: (message: string, error: unknown) => void
}

/** One guest's place on someone's board, from asking for the host to leaving. */
export interface BoardGuest {
  /** Names the board on this device; not secret, and not the link's room. */
  readonly roomId: string
  state(): GuestState
  /**
   * What this guest can still add, less what it did since the host last said; null while it is not
   * known, as on the board of an older version's host.
   */
  room(): GuestBoardRoom | null
  /** The same for `createGuestEditLimits`, which also notes there what this guest adds. */
  readonly roomLeft: GuestRoomLeft
  /** Follows `state` or `room` changing; returns the unsubscribe. */
  onChange(handler: () => void): () => void
  /** The board as `openCollabRoom` joins it; usable from the first `on-board` on. */
  readonly joinRoom: JoinCollabRoom
  /**
   * The host's copy has to replace this guest's: close the room and open it anew. `limit` says
   * what is full, for an edit that was too large.
   */
  onReload(handler: (reason: ReloadReason, limit?: FullReason) => void): () => void
  /** Leaves for good, telling the host. Safe to call at any time and more than once. */
  leave(): void
}
