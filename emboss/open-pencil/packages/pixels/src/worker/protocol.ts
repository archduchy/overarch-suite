import type { JournalEntry } from '../journal/format'
import type { PNGLimits } from '../png/decode'
import type { PNGBand } from '../png/encode'
import type { Brush } from '../stroke/brush'
import type { Share } from '../stroke/part'
import type { TileGrid } from '../tiles'

/**
 * What the page and a worker say to each other. A job is opened, gets its tiles in as many
 * messages as it takes, may get more data, and is then run once; the answer has its number.
 */
export interface SentTile {
  set: 'pixels' | 'selection'
  key: number
  /** Null is a selection tile that is selected everywhere. */
  bytes: Uint8ClampedArray<ArrayBuffer> | Uint8Array<ArrayBuffer> | null
}

/** A tile's place and new pixels; `undefined` means it is empty now. */
export type ChangedTile = [key: number, tile: Uint8ClampedArray<ArrayBuffer> | undefined]

export interface SentPicture {
  width: number
  height: number
  tiles: ChangedTile[]
}

/** Every kind of job: what opens it and what comes back. */
export interface Jobs {
  /** One band of a PNG; the tiles' keys are their columns. */
  band: { open: { width: number; rows: number }; result: PNGBand }
  /** A PNG file into tiles. */
  decode: { open: { file: Uint8Array<ArrayBuffer>; limits?: PNGLimits }; result: SentPicture }
  /** A share of a stroke. Its data are dab lists. */
  stroke: {
    open: { width: number; height: number; brush: Brush; share: Share; selected: boolean }
    result: ChangedTile[]
  }
  /** Adds a state to the journal; `tiles` gives each place the number its tile was sent under. */
  'journal-state': {
    open: { name: string; width: number; height: number; tiles: [key: number, tile: number][] }
    result: null
  }
  'journal-note': { open: { note: unknown }; result: null }
  /** What was in the journal when it was opened. */
  'journal-entries': { open: null; result: { entries: JournalEntry[]; damaged: boolean } }
  'journal-read': { open: { name: string }; result: SentPicture | null }
}

export type JobKind = keyof Jobs

type OpenRequest = {
  [K in JobKind]: { id: number; do: 'open'; kind: K; open: Jobs[K]['open'] }
}[JobKind]

export type Request =
  | OpenRequest
  | { id: number; do: 'tiles'; tiles: SentTile[] }
  | { id: number; do: 'data'; data: Float64Array<ArrayBuffer> }
  | { id: number; do: 'run' }
  | { id: number; do: 'drop' }

export type Reply = { id: number; result: Jobs[JobKind]['result'] } | { id: number; error: string }

/** The end of a line to the other side: a `Worker`, a `MessagePort`, or a worker's own scope. */
export interface Port {
  postMessage(message: unknown, transfer: Transferable[]): void
  addEventListener(type: 'message', listener: (event: MessageEvent) => void): void
}

export const sendPicture = (grid: TileGrid): SentPicture => ({
  width: grid.width,
  height: grid.height,
  tiles: [...grid.tiles]
})
