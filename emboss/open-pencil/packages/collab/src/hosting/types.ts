import { MINUTE_MS, SECOND_MS } from '@open-pencil/std/timing'

/** What someone on a board may do: change it, or only look, point, and talk. */
export type BoardRole = 'edit' | 'view'

/** The longest name a person has on a board. */
export const MAX_PERSON_NAME = 40

/** People on a board at once besides its host, whose connection carries everything for them all. */
export const MAX_BOARD_GUESTS = 12

/** How long hosting waits for things. Tests shorten them. */
export interface HostingTiming {
  /** Between two tries to reach a host that does not answer, growing up to `knockMaxMs`. */
  knockMs: number
  knockMaxMs: number
  /** Without the introduction service before saying it cannot be reached. */
  unreachableMs: number
  /** With the service but without an answer before saying the host is not there. */
  hostSilentMs: number
  /** For two sides to connect once the host has answered. */
  connectMs: number
  /** Without a sign of life before a connection counts as gone; asked for at a third of it. */
  silentMs: number
  /** Reconnecting before saying the host is offline. */
  offlineMs: number
  /** How long someone may wait at the door. */
  doorMs: number
  /** How long the host keeps the place of someone whose connection dropped. */
  awayMs: number
}

export const HOSTING_TIMING: HostingTiming = {
  knockMs: 2 * SECOND_MS,
  knockMaxMs: 15 * SECOND_MS,
  unreachableMs: 12 * SECOND_MS,
  hostSilentMs: 8 * SECOND_MS,
  connectMs: 20 * SECOND_MS,
  silentMs: 15 * SECOND_MS,
  offlineMs: 30 * SECOND_MS,
  doorMs: 10 * MINUTE_MS,
  awayMs: 30 * MINUTE_MS
}
