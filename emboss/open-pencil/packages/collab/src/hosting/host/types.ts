import type { JoinCollabRoom } from '#collab/room/transport'

import type { Color } from '@open-pencil/scene-graph/primitives'

import type { Introducer, PeerLinks } from '../connection'
import type { FileValues } from '../gate/storable'
import type { FullReason, SizeLimits } from '../size/budget'
import type { BoardRole, HostingTiming } from '../types'

/** Someone the host let in. They stay listed through a dropped connection until they leave. */
export interface BoardPerson {
  /** Stable while they are on the board; also their peer ID in the room. */
  readonly id: string
  readonly name: string
  readonly role: BoardRole
  /** `away` while their connection is down and they may come back by themselves. */
  readonly presence: 'here' | 'away'
  /** Their awareness client, once their copy of the board is open: finds their color and cursor. */
  readonly clientId: number | null
  /** The part of what one person may add that they have used: 0 for nothing, 1 for all of it. */
  readonly share: number
}

/** How large the board is, as far as guests can still add to it. */
export interface BoardSize {
  /** 1 is as full as guests can make it; the host's own work can go past that. */
  readonly fullness: number
  /** `near` when little is left, `full` when guests can make small changes only. */
  readonly level: 'ok' | 'near' | 'full'
}

/** Someone at the door. */
export interface WaitingPerson {
  readonly id: string
  readonly name: string
  /** When they came to the door, as `Date.now()` gives it. */
  readonly since: number
}

export interface BoardHostState {
  readonly phase:
    /** Contacting the introduction service; the link does not work yet. */
    | 'starting'
    /** The link works. */
    | 'open'
    /** The service cannot be reached: people on the board stay, newcomers cannot get in. */
    | 'unreachable'
    /** Final. */
    | 'stopped'
  /** The link to give out; empty once stopped. A secret: never log it or put it in an address. */
  readonly link: string
  /** Whether newcomers wait to be let in. */
  readonly door: boolean
  readonly defaultRole: BoardRole
  readonly guestsMayKeepCopy: boolean
  readonly people: readonly BoardPerson[]
  readonly waiting: readonly WaitingPerson[]
  readonly size: BoardSize
}

/** Moments worth telling the host's user about; lists and settings are in the state. */
export type BoardHostEvent =
  | { readonly kind: 'at-the-door'; readonly person: WaitingPerson }
  | { readonly kind: 'joined'; readonly person: BoardPerson }
  | { readonly kind: 'left'; readonly person: BoardPerson }
  /** Someone was disconnected for sending too much, or what a board refuses. */
  | { readonly kind: 'dropped'; readonly person: BoardPerson }
  /** An edit was refused and the person's copy is being replaced with the host's. */
  | { readonly kind: 'edit-refused'; readonly person: BoardPerson }
  /**
   * Someone has used most of what one person may add or, without a person, guests together can add
   * little more, and nothing once the board `isFull`.
   */
  | { readonly kind: 'near-full'; readonly person: BoardPerson | null; readonly isFull: boolean }
  /** Someone's edit was turned down, as it would have gone past a limit of the board's size. */
  | { readonly kind: 'too-large'; readonly person: BoardPerson; readonly reason: FullReason }
  /** Someone was disconnected, as the board is larger than their version of the app can open. */
  | {
      readonly kind: 'cannot-open'
      readonly person: BoardPerson
      readonly why: 'old-version' | 'too-large'
    }

export interface BoardHostOptions {
  introducer: Introducer
  links: PeerLinks
  /** The host's name as guests are told it. */
  name: string
  /** What a save of the document open now can hold, which guests may not go beyond. */
  file: FileValues
  /** On unless given: each newcomer waits for `admit`. */
  door?: boolean
  /** `edit` unless given: what newcomers get. */
  defaultRole?: BoardRole
  /** On unless given. */
  guestsMayKeepCopy?: boolean
  /**
   * The colors guests are seen in, handed out in this order so that no two people share one while
   * another is free. Leave out the host's own. Without any, guests pick theirs.
   */
  guestColors?: readonly Color[]
  /** How large guests can make the board, where a test cannot fill it. */
  sizeLimits?: Partial<SizeLimits>
  timing?: Partial<HostingTiming>
  report?: (message: string, error: unknown) => void
}

/** One board hosted from this device, from opening it to `stop`. */
export interface BoardHost {
  /** Names the board on this device; not secret, and not the link's room. */
  readonly roomId: string
  state(): BoardHostState
  /** Follows `state` changing; returns the unsubscribe. */
  onChange(handler: () => void): () => void
  onEvent(handler: (event: BoardHostEvent) => void): () => void
  /** The board as `openCollabRoom` joins it. Guests wait until it is open. */
  readonly joinRoom: JoinCollabRoom
  /** Turning the door off lets in nobody already waiting. */
  setDoor(on: boolean): void
  /** For people who join later; those here keep theirs. */
  setDefaultRole(role: BoardRole): void
  setGuestsMayKeepCopy(allowed: boolean): void
  setRole(personId: string, role: BoardRole): void
  /** Lets someone in, with the default role unless given one. */
  admit(waitingId: string, role?: BoardRole): void
  decline(waitingId: string): void
  /**
   * The layers someone added since the board was opened, also someone who has left, for removing
   * them all in one step. What others would lose with them is left out.
   */
  layersAddedBy(personId: string): readonly string[]
  /** Takes someone off the board and replaces the link they came with. */
  remove(personId: string): Promise<void>
  /** Makes a new link. The old one stops working; people on the board stay. */
  replaceLink(): Promise<string>
  /** Changes the name guests are told. */
  setName(name: string): void
  /** Ends hosting and tells the guests. Settles once they have been told, within a second. */
  stop(): Promise<void>
}
