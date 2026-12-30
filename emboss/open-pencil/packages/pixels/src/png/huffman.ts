/** Code lengths and codes for one Huffman table of a deflate block. */
export interface HuffmanCode {
  lengths: Uint8Array
  /** Codes with their bits already in the order deflate writes them. */
  codes: Uint16Array
}

/** How many symbols of each code length a plain Huffman tree gives, longest cut to `limit`. */
function countLengths(sorted: Uint32Array, limit: number): Uint32Array {
  // Moffat and Katajainen: the tree built inside the sorted counts, in place.
  const a = Float64Array.from(sorted)
  const n = a.length
  a[0] += a[1]
  let root = 0
  let leaf = 2
  for (let next = 1; next < n - 1; next++) {
    if (leaf >= n || a[root] < a[leaf]) {
      a[next] = a[root]
      a[root++] = next
    } else a[next] = a[leaf++]
    if (leaf >= n || (root < next && a[root] < a[leaf])) {
      a[next] += a[root]
      a[root++] = next
    } else a[next] += a[leaf++]
  }
  a[n - 2] = 0
  for (let next = n - 3; next >= 0; next--) a[next] = a[a[next]] + 1
  const counts = new Uint32Array(limit + 1)
  let open = 1
  let depth = 0
  let inner = n - 2
  let placed = 0
  while (open > 0) {
    let used = 0
    while (inner >= 0 && a[inner] === depth) {
      used++
      inner--
    }
    const leaves = open - used
    counts[Math.min(depth, limit)] += leaves
    placed += leaves
    open = 2 * used
    depth++
    if (placed >= n) break
  }
  return counts
}

/** Makes room again after long codes were cut, so the lengths form a complete code. */
function repairLengths(counts: Uint32Array, limit: number): void {
  let total = 0
  for (let bits = 1; bits <= limit; bits++) total += counts[bits] * 2 ** (limit - bits)
  while (total > 2 ** limit) {
    counts[limit]--
    for (let bits = limit - 1; bits > 0; bits--) {
      if (counts[bits] === 0) continue
      counts[bits]--
      counts[bits + 1] += 2
      break
    }
    total--
  }
}

function reverseBits(code: number, length: number): number {
  let out = 0
  for (let i = 0; i < length; i++) out |= ((code >>> i) & 1) << (length - 1 - i)
  return out
}

/** The canonical codes for given lengths. */
export function codesFor(lengths: Uint8Array): HuffmanCode {
  const counts = new Uint32Array(17)
  for (const bits of lengths) counts[bits]++
  counts[0] = 0
  const next = new Uint32Array(17)
  for (let bits = 1; bits < 17; bits++) next[bits] = (next[bits - 1] + counts[bits - 1]) << 1
  const codes = new Uint16Array(lengths.length)
  lengths.forEach((bits, symbol) => {
    if (bits > 0) codes[symbol] = reverseBits(next[bits]++, bits)
  })
  return { lengths, codes }
}

/** The shortest code for symbols used `counts[symbol]` times, no code longer than `limit`. */
export function huffmanCode(counts: Uint32Array, limit: number): HuffmanCode {
  const lengths = new Uint8Array(counts.length)
  const used: number[] = []
  counts.forEach((count, symbol) => {
    if (count > 0) used.push(symbol)
  })
  // Deflate wants at least two codes in a table.
  for (let symbol = 0; used.length < 2; symbol++) if (!used.includes(symbol)) used.push(symbol)
  used.sort((a, b) => counts[a] - counts[b] || a - b)
  if (used.length === 2) for (const symbol of used) lengths[symbol] = 1
  else {
    const perLength = countLengths(
      Uint32Array.from(used, (symbol) => counts[symbol]),
      limit
    )
    repairLengths(perLength, limit)
    let at = 0
    for (let bits = limit; bits > 0; bits--) {
      for (let i = 0; i < perLength[bits]; i++) lengths[used[at++]] = bits
    }
  }
  return codesFor(lengths)
}
