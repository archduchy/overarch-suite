/** Something that keeps messages in memory, and can give them up. */
interface Holder {
  /** Ends what holds the messages; called while it holds the most of all. */
  giveUp: () => void
}

/** Memory that several connections share, so that many at once hold no more than a few would. */
export interface Pool {
  /** Says how much one holds now; 0 once it is gone. */
  hold(holder: Holder, bytes: number): void
}

/** Past `most` in all, the one holding the most gives up: a slow one, or one that sends too much. */
export function createPool(most: number): Pool {
  const holding = new Map<Holder, number>()
  let total = 0
  return {
    hold(holder, bytes) {
      total += bytes - (holding.get(holder) ?? 0)
      if (bytes === 0) holding.delete(holder)
      else holding.set(holder, bytes)
      while (total > most && holding.size > 0) {
        const [largest, held] = Array.from(holding).reduce((a, b) => (b[1] > a[1] ? b : a))
        // It may not say so itself, when it is at its end already.
        holding.delete(largest)
        total -= held
        largest.giveUp()
      }
    }
  }
}
