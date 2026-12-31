const SHORTEST_MATCH = 4
const LONG = 15

/** An LZ4 block of a known size, as each part of a binary Roblox file is packed. */
export function unpackLZ4(packed: Uint8Array, size: number): Uint8Array {
  const result = new Uint8Array(size)
  let from = 0
  let to = 0
  const broken = () => new Error('The file is damaged: a packed part does not unpack')
  const length = (start: number) => {
    let total = start
    if (start !== LONG) return total
    for (;;) {
      if (from >= packed.length) throw broken()
      const more = packed[from++]
      total += more
      if (more !== 255) return total
    }
  }
  while (from < packed.length) {
    const token = packed[from++]
    const literals = length(token >>> 4)
    if (from + literals > packed.length || to + literals > size) throw broken()
    result.set(packed.subarray(from, from + literals), to)
    from += literals
    to += literals
    if (from >= packed.length) break
    const back = packed[from] | (packed[from + 1] << 8)
    from += 2
    const matched = length(token & LONG) + SHORTEST_MATCH
    if (back === 0 || back > to || to + matched > size) throw broken()
    // A match may reach into what it is writing, so it is copied one byte after another.
    for (let index = 0; index < matched; index++, to++) result[to] = result[to - back]
  }
  if (to !== size) throw broken()
  return result
}
