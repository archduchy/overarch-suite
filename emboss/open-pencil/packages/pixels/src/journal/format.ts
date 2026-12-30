import { bytesToHex, hexToBytes } from '@noble/hashes/utils.js'

import { crc32 } from '../png/checksums'
import { TILE_BYTES, TILE_PIXELS, pixelsOf, type Tile, type TileGrid } from '../tiles'

/**
 * The crash journal: a file that only grows. After a fixed start come records, each with its
 * length and checksum, so a file cut off in the middle of a write is good up to the last whole
 * record. Tiles are stored once under a name made from their content; a state is the list of
 * the tiles it shows. Everything here works on bytes only; `log.ts` writes them to a file.
 */
export const JOURNAL_START = new TextEncoder().encode('PXTILES1')

/** Length, checksum, kind. */
const HEAD = 9
const ID_BYTES = 16
/** Nothing we write is longer, so a damaged length is noticed before memory is asked for. */
const LONGEST = 64 << 20

const KIND_TILE = 1
const KIND_STATE = 2
const KIND_NOTE = 3

const RAW = 0
/** Every pixel the same: only one is stored. */
const PLAIN = 1

/** A tile's name in the journal: 32 hexadecimal digits made from its bytes. */
export type TileId = string

export interface JournalState {
  name: string
  width: number
  height: number
  /** Tile key to the content shown there. */
  tiles: ReadonlyMap<number, TileId>
}

export type JournalEntry =
  | { kind: 'state'; state: JournalState }
  /** Anything that can be written as JSON, for whoever uses the journal. */
  | { kind: 'note'; note: unknown }

/** Where a tile lies in the file. */
export interface TilePlace {
  at: number
  length: number
}

export interface JournalContents {
  tiles: Map<TileId, TilePlace>
  /** States and notes in the order they were written. */
  entries: JournalEntry[]
  /** Everything from here on is torn or damaged and can be cut off. 0 is no journal at all. */
  end: number
  /** Whether there was something behind `end`. */
  damaged: boolean
}

/** Reads `length` bytes from place `at`; fewer when the file ends there. */
export type ReadBytes = (at: number, length: number) => Uint8Array

function idBytes(id: TileId): Uint8Array {
  const bytes = hexToBytes(id)
  if (bytes.length !== ID_BYTES) throw new RangeError('Not a tile name')
  return bytes
}

const names = new WeakMap<Tile, Promise<TileId>>()

async function digest(bytes: Uint8Array<ArrayBuffer> | Tile): Promise<string> {
  const hash = await crypto.subtle.digest('SHA-256', bytes)
  return bytesToHex(new Uint8Array(hash, 0, ID_BYTES))
}

/** The name of a finished tile. It is worked out once and remembered for as long as it lives. */
export function tileId(tile: Tile): Promise<TileId> {
  let id = names.get(tile)
  if (!id) {
    id = digest(tile)
    names.set(tile, id)
  }
  return id
}

/** A picture's state as the journal stores it, under the name `stateName` gives. */
export async function describeState(grid: TileGrid): Promise<JournalState> {
  const { width, height } = grid
  const listed = [...grid.tiles].sort((a, b) => a[0] - b[0])
  const ids = await Promise.all(listed.map(([, tile]) => tileId(tile)))
  const tiles = new Map(listed.map(([key], i) => [key, ids[i]]))
  return { name: await stateName(width, height, tiles), width, height, tiles }
}

/** `px-` and 32 digits. The same pixels have the same name, on every computer. */
export async function stateName(
  width: number,
  height: number,
  tiles: ReadonlyMap<number, TileId>
): Promise<string> {
  const sorted = [...tiles].sort((a, b) => a[0] - b[0])
  const text = `${width}x${height};${sorted.map(([key, id]) => `${key}:${id}`).join(',')}`
  return `px-${await digest(new TextEncoder().encode(text))}`
}

function record(kind: number, length: number, fill: (body: Uint8Array) => void) {
  const out = new Uint8Array(HEAD + length)
  out[8] = kind
  fill(out.subarray(HEAD))
  const view = new DataView(out.buffer)
  view.setUint32(0, length)
  view.setUint32(4, crc32(out.subarray(8)))
  return out
}

export function tileRecord(id: TileId, tile: Tile): Uint8Array<ArrayBuffer> {
  const px = pixelsOf(tile)
  let plain = true
  for (let i = 1; i < TILE_PIXELS && plain; i++) plain = px[i] === px[0]
  const bytes = plain ? tile.subarray(0, 4) : tile
  return record(KIND_TILE, ID_BYTES + 1 + bytes.length, (body) => {
    body.set(idBytes(id))
    body[ID_BYTES] = plain ? PLAIN : RAW
    body.set(bytes, ID_BYTES + 1)
  })
}

export function stateRecord(state: JournalState): Uint8Array<ArrayBuffer> {
  const name = new TextEncoder().encode(state.name)
  const head = 4 + name.length
  return record(KIND_STATE, head + 12 + state.tiles.size * (4 + ID_BYTES), (body) => {
    const view = new DataView(body.buffer, body.byteOffset, body.length)
    view.setUint32(0, name.length)
    body.set(name, 4)
    view.setUint32(head, state.width)
    view.setUint32(head + 4, state.height)
    view.setUint32(head + 8, state.tiles.size)
    let at = head + 12
    for (const [key, id] of state.tiles) {
      view.setUint32(at, key)
      body.set(idBytes(id), at + 4)
      at += 4 + ID_BYTES
    }
  })
}

export function noteRecord(note: unknown): Uint8Array<ArrayBuffer> {
  const text = new TextEncoder().encode(JSON.stringify(note))
  return record(KIND_NOTE, text.length, (body) => body.set(text))
}

function readState(body: Uint8Array): JournalState {
  const view = new DataView(body.buffer, body.byteOffset, body.length)
  const head = 4 + view.getUint32(0)
  const name = new TextDecoder('utf-8', { fatal: true }).decode(body.subarray(4, head))
  const tiles = new Map<number, TileId>()
  const count = view.getUint32(head + 8)
  for (let i = 0, at = head + 12; i < count; i++, at += 4 + ID_BYTES) {
    tiles.set(view.getUint32(at), bytesToHex(body.subarray(at + 4, at + 4 + ID_BYTES)))
  }
  return { name, width: view.getUint32(head), height: view.getUint32(head + 4), tiles }
}

/** One record's kind and body, or null when it is torn or damaged. */
function readRecord(read: ReadBytes, at: number, size: number) {
  if (at + HEAD > size) return null
  const head = read(at, HEAD)
  if (head.length < HEAD) return null
  const view = new DataView(head.buffer, head.byteOffset, HEAD)
  const length = view.getUint32(0)
  const sum = view.getUint32(4)
  const kind = head[8]
  if (length > LONGEST || at + HEAD + length > size) return null
  const whole = read(at + 8, length + 1)
  if (whole.length !== length + 1 || crc32(whole) !== sum) return null
  return { kind, body: whole.subarray(1), next: at + HEAD + length }
}

function isTile(body: Uint8Array): boolean {
  const bytes = body.length - ID_BYTES - 1
  return body[ID_BYTES] === RAW ? bytes === TILE_BYTES : body[ID_BYTES] === PLAIN && bytes === 4
}

/** Goes through a journal up to its torn or damaged end. Pixels are left in the file. */
export function scanJournal(read: ReadBytes, size: number): JournalContents {
  const out: JournalContents = { tiles: new Map(), entries: [], end: 0, damaged: size > 0 }
  const start = read(0, JOURNAL_START.length)
  if (start.length !== JOURNAL_START.length) return out
  if (!start.every((v, i) => v === JOURNAL_START[i])) return out
  out.end = JOURNAL_START.length
  for (;;) {
    const found = readRecord(read, out.end, size)
    if (!found) break
    const { kind, body, next } = found
    try {
      if (kind === KIND_TILE) {
        if (!isTile(body)) break
        out.tiles.set(bytesToHex(body.subarray(0, ID_BYTES)), {
          at: out.end,
          length: next - out.end
        })
      } else if (kind === KIND_STATE) out.entries.push({ kind: 'state', state: readState(body) })
      else if (kind === KIND_NOTE) {
        const note: unknown = JSON.parse(new TextDecoder().decode(body))
        out.entries.push({ kind: 'note', note })
      } else break
    } catch {
      break
    }
    out.end = next
  }
  out.damaged = out.end < size
  return out
}

/** A tile's pixels from the file, or null when they are damaged. */
export function readTile(read: ReadBytes, place: TilePlace): Tile | null {
  const found = readRecord(read, place.at, place.at + place.length)
  if (!found || found.kind !== KIND_TILE || !isTile(found.body)) return null
  const bytes = found.body.subarray(ID_BYTES + 1)
  const tile = new Uint8ClampedArray(TILE_BYTES)
  if (found.body[ID_BYTES] === RAW) tile.set(bytes)
  else pixelsOf(tile).fill(new DataView(bytes.buffer, bytes.byteOffset, 4).getUint32(0, LITTLE))
  return tile
}

const LITTLE = new Uint8Array(Uint32Array.of(1).buffer)[0] === 1

/** `scanJournal` and `readTile` for a journal that is in memory already. */
export const bytesReader =
  (bytes: Uint8Array): ReadBytes =>
  (at, length) =>
    bytes.subarray(at, at + length)
