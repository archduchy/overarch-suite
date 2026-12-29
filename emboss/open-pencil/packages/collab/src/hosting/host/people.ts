import type { Color } from '@open-pencil/scene-graph/primitives'

import type { Refusal } from '../introduction/messages'
import type { BoardRole } from '../types'
import type { LinkSession } from '../wire/session'

/** Someone the host let in, for as long as the board is hosted or until they leave. */
export interface Member {
  readonly id: string
  readonly name: string
  role: BoardRole
  /** The color everyone sees them in, given each time they take a place on the board. */
  color: Color | undefined
  /** Their connection; null while it is down. */
  session: LinkSession | null
  /** Whether the app they are connected with now takes large boards. */
  takesLargeBoards: boolean
  /** What brings them back by themselves, known to them and the host only. */
  readonly ticket: Uint8Array<ArrayBuffer>
  /** Whether they have a place on the board; one away too long gives it up until they return. */
  listed: boolean
  /** What their ticket is answered with once they may not come back. */
  refusal: Refusal | null
  /** Stops answering their ticket. */
  stopAnswering: () => void
  awayTimer: ReturnType<typeof setTimeout> | undefined
}

/** One connection from its first word to its end. */
export interface Connection {
  readonly session: LinkSession
  stage: 'hello' | 'door' | 'in'
  member: Member | null
  visitor: Visitor | null
  takesLargeBoards: boolean
  gone: boolean
}

/** Someone who asked to be let in. */
export interface Visitor {
  readonly id: string
  readonly name: string
  readonly since: number
  readonly connection: Connection
  readonly timer: ReturnType<typeof setTimeout>
}
