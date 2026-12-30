import { huffmanCode, type HuffmanCode } from './huffman'

/**
 * A quick deflate that runs at once, without a stream, and whose pieces can be joined: every
 * piece ends on a whole byte and is not the last block. Pieces made by different workers, one
 * after the other, are one valid stream.
 */

const HASH_BITS = 15
const WINDOW = 32768
const MIN_MATCH = 4
const MAX_MATCH = 258
const BLOCK_TOKENS = 1 << 15
const END = 256

/** For a match length or distance: its symbol, and how many extra bits follow. */
interface Ranges {
  symbol: Uint8Array
  base: Uint16Array
  extra: Uint8Array
}

function lengthRanges(): Ranges {
  const symbol = new Uint8Array(MAX_MATCH + 1)
  const base = new Uint16Array(29)
  const extra = new Uint8Array(29)
  let at = 3
  for (let s = 0; s < 28; s++) {
    extra[s] = s < 8 ? 0 : (s >> 2) - 1
    base[s] = at
    for (let i = 0; i < 1 << extra[s]; i++) if (at <= MAX_MATCH) symbol[at++] = s
  }
  base[28] = MAX_MATCH
  symbol[MAX_MATCH] = 28
  return { symbol, base, extra }
}

function distanceRanges(): Ranges {
  const symbol = new Uint8Array(WINDOW + 1)
  const base = new Uint16Array(30)
  const extra = new Uint8Array(30)
  let at = 1
  for (let s = 0; s < 30; s++) {
    extra[s] = s < 4 ? 0 : (s >> 1) - 1
    base[s] = at
    for (let i = 0; i < 1 << extra[s]; i++) symbol[at++] = s
  }
  return { symbol, base, extra }
}

const LENGTHS = lengthRanges()
const DISTANCES = distanceRanges()
const CODE_ORDER = [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15]

class BitWriter {
  private bytes: Uint8Array<ArrayBuffer>
  private at = 0
  private buffer = 0
  private count = 0

  constructor(size: number) {
    this.bytes = new Uint8Array(size)
  }

  /** Makes sure `more` bytes fit. */
  reserve(more: number): void {
    if (this.at + more + 8 <= this.bytes.length) return
    const next = new Uint8Array(Math.max(this.bytes.length * 2, this.at + more + 8))
    next.set(this.bytes.subarray(0, this.at))
    this.bytes = next
  }

  /** At most 16 bits a call. */
  bits(value: number, length: number): void {
    this.buffer |= value << this.count
    this.count += length
    while (this.count >= 8) {
      this.bytes[this.at++] = this.buffer
      this.buffer >>>= 8
      this.count -= 8
    }
  }

  align(): void {
    if (this.count > 0) this.bytes[this.at++] = this.buffer
    this.buffer = 0
    this.count = 0
  }

  raw(data: Uint8Array): void {
    this.reserve(data.length)
    this.bytes.set(data, this.at)
    this.at += data.length
  }

  done(): Uint8Array<ArrayBuffer> {
    return this.bytes.slice(0, this.at)
  }
}

/** Runs of equal code lengths, as [symbol, extra bits, extra value]. */
function packLengths(lengths: Uint8Array): [number, number, number][] {
  const out: [number, number, number][] = []
  for (let i = 0; i < lengths.length;) {
    const value = lengths[i]
    let run = 1
    while (i + run < lengths.length && lengths[i + run] === value) run++
    i += run
    if (value === 0) {
      while (run >= 11) {
        const n = Math.min(run, 138)
        out.push([18, 7, n - 11])
        run -= n
      }
      if (run >= 3) {
        out.push([17, 3, run - 3])
        run = 0
      }
    } else {
      out.push([value, 0, 0])
      run--
      while (run >= 3) {
        const n = Math.min(run, 6)
        out.push([16, 2, n - 3])
        run -= n
      }
    }
    while (run-- > 0) out.push([value, 0, 0])
  }
  return out
}

function usedLength(lengths: Uint8Array, least: number): number {
  let n = lengths.length
  while (n > least && lengths[n - 1] === 0) n--
  return n
}

function writeTables(out: BitWriter, literals: HuffmanCode, distances: HuffmanCode): void {
  const nLiterals = usedLength(literals.lengths, 257)
  const nDistances = usedLength(distances.lengths, 1)
  const all = new Uint8Array(nLiterals + nDistances)
  all.set(literals.lengths.subarray(0, nLiterals))
  all.set(distances.lengths.subarray(0, nDistances), nLiterals)
  const packed = packLengths(all)
  const counts = new Uint32Array(19)
  for (const [symbol] of packed) counts[symbol]++
  const code = huffmanCode(counts, 7)
  let nCodes = 19
  while (nCodes > 4 && code.lengths[CODE_ORDER[nCodes - 1]] === 0) nCodes--
  out.bits(nLiterals - 257, 5)
  out.bits(nDistances - 1, 5)
  out.bits(nCodes - 4, 4)
  for (let i = 0; i < nCodes; i++) out.bits(code.lengths[CODE_ORDER[i]], 3)
  for (const [symbol, extra, value] of packed) {
    out.bits(code.codes[symbol], code.lengths[symbol])
    if (extra > 0) out.bits(value, extra)
  }
}

/** Tokens are a byte, or a match as `length << 16 | distance` (distance 32768 as 0x8000). */
function writeBlock(out: BitWriter, tokens: Uint32Array, count: number): void {
  const nLiterals = new Uint32Array(286)
  const nDistances = new Uint32Array(30)
  for (let i = 0; i < count; i++) {
    const token = tokens[i]
    if (token < 256) nLiterals[token]++
    else {
      nLiterals[257 + LENGTHS.symbol[token >>> 16]]++
      nDistances[DISTANCES.symbol[token & 0xffff]]++
    }
  }
  nLiterals[END] = 1
  const literals = huffmanCode(nLiterals, 15)
  const distances = huffmanCode(nDistances, 15)
  out.reserve(count * 6 + 1024)
  out.bits(0, 1)
  out.bits(2, 2)
  writeTables(out, literals, distances)
  const { lengths, codes } = literals
  for (let i = 0; i < count; i++) {
    const token = tokens[i]
    if (token < 256) {
      out.bits(codes[token], lengths[token])
      continue
    }
    const length = token >>> 16
    const s = LENGTHS.symbol[length]
    out.bits(codes[257 + s], lengths[257 + s])
    if (LENGTHS.extra[s] > 0) out.bits(length - LENGTHS.base[s], LENGTHS.extra[s])
    const distance = token & 0xffff
    const d = DISTANCES.symbol[distance]
    out.bits(distances.codes[d], distances.lengths[d])
    if (DISTANCES.extra[d] > 0) out.bits(distance - DISTANCES.base[d], DISTANCES.extra[d])
  }
  out.bits(codes[END], lengths[END])
}

/** One piece of a raw deflate stream. Never the last one: end the whole with `DEFLATE_END`. */
export function deflatePiece(data: Uint8Array): Uint8Array<ArrayBuffer> {
  const out = new BitWriter((data.length >> 1) + 1024)
  const head = new Int32Array(1 << HASH_BITS).fill(-WINDOW - 1)
  const tokens = new Uint32Array(BLOCK_TOKENS)
  let count = 0
  let misses = 0
  const last = data.length - MIN_MATCH
  let i = 0
  while (i < data.length) {
    let length = 0
    let from = 0
    if (i <= last) {
      const four = data[i] | (data[i + 1] << 8) | (data[i + 2] << 16) | (data[i + 3] << 24)
      const slot = Math.imul(four, 0x9e3779b1) >>> (32 - HASH_BITS)
      from = head[slot]
      head[slot] = i
      if (
        i - from <= WINDOW &&
        data[from] === data[i] &&
        data[from + 1] === data[i + 1] &&
        data[from + 2] === data[i + 2] &&
        data[from + 3] === data[i + 3]
      ) {
        const most = Math.min(MAX_MATCH, data.length - i)
        length = MIN_MATCH
        while (length < most && data[from + length] === data[i + length]) length++
      }
    }
    if (length > 0) {
      tokens[count++] = (length << 16) | (i - from)
      i += length
      misses = 0
    } else {
      // The longer nothing repeats, the fewer places are looked at.
      const run = Math.min(1 + (misses >> 6), 16, data.length - i, BLOCK_TOKENS - count)
      for (let k = 0; k < run; k++) tokens[count++] = data[i++]
      misses++
    }
    if (count === BLOCK_TOKENS) {
      writeBlock(out, tokens, count)
      count = 0
    }
  }
  if (count > 0) writeBlock(out, tokens, count)
  out.reserve(16)
  // An empty stored block brings the stream back to a whole byte.
  out.bits(0, 3)
  out.align()
  out.raw(Uint8Array.of(0, 0, 255, 255))
  return out.done()
}

/** The last block of a stream made of pieces: empty, with the fixed code. */
export const DEFLATE_END = Uint8Array.of(3, 0)
