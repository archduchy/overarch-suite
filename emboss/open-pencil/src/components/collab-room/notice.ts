import type { BoardConnection, GuestEnd } from '@open-pencil/collab/hosting'

/** What a board's canvas says while its host is out of reach, or once the visit is over. */
export type BoardNoticeState =
  | {
      kind: 'connection'
      connection: Exclude<BoardConnection, 'live'>
      hostName: string
      mayKeepCopy: boolean
    }
  | { kind: 'copy'; reason: GuestEnd }
