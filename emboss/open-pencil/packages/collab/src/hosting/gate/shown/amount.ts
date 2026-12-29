/** What layers take: how many there are, and the bytes of what they hold beside a plain one. */
export interface Amount {
  readonly layers: number
  readonly bytes: number
}

/** What the editor takes for a plain layer it makes to show an instance, with all that is in it. */
export const BUILT_LAYER_BYTES = 12_000

/**
 * Far more than any device could hold, and still exact when as many such numbers are added up as a
 * document can have layers. What has come this far stays there, whatever is taken off it.
 */
const MOST_LAYERS = 1e9
const MOST_BYTES = 1e10

export const NOTHING: Amount = { layers: 0, bytes: 0 }
export const TOO_MUCH: Amount = { layers: MOST_LAYERS, bytes: MOST_BYTES }

const plus = (sum: number, more: number, times: number, most: number) =>
  sum >= most || (times > 0 && more >= most) ? most : Math.min(most, sum + more * times)

/** Adds an amount so many times; a negative number of times takes it off. */
export const add = (sum: Amount, more: Amount, times = 1): Amount =>
  times === 0
    ? sum
    : {
        layers: plus(sum.layers, more.layers, times, MOST_LAYERS),
        bytes: plus(sum.bytes, more.bytes, times, MOST_BYTES)
      }

export const addBytes = (sum: Amount, bytes: number): Amount =>
  bytes === 0 ? sum : { layers: sum.layers, bytes: plus(sum.bytes, bytes, 1, MOST_BYTES) }

/** The larger of two amounts, each part by itself. */
export const larger = (one: Amount, other: Amount): Amount => ({
  layers: Math.max(one.layers, other.layers),
  bytes: Math.max(one.bytes, other.bytes)
})

/** What of an amount is not there yet. */
export const lacking = (wanted: Amount, held: Amount): Amount => {
  const [layers, bytes] = [wanted.layers - held.layers, wanted.bytes - held.bytes]
  return layers > 0 || bytes > 0
    ? { layers: Math.max(0, layers), bytes: Math.max(0, bytes) }
    : NOTHING
}

/** The bytes an amount takes in all once the editor has made it. */
export const builtBytes = ({ layers, bytes }: Amount): number =>
  Math.min(MOST_BYTES, layers * BUILT_LAYER_BYTES + bytes)
