import type { UnbuiltChange } from '../gate/shown'

/**
 * Remembers which guest had the editor make what the document does not hold, for each layer that
 * lacks it, so that it is given back to that guest whoever adds or deletes it.
 */
export function createUnbuiltLedger(charge: (guestId: string, bytes: number) => void) {
  const owed = new Map<string, Map<string, number>>()
  /** One layer may lack something and have a text that the host's app writes. */
  const entryOf = ({ id, kind }: UnbuiltChange) => (kind === 'text' ? `${id}\u001ftext` : id)

  function giveBack(id: string, bytes: number, first: string | null) {
    const guests = owed.get(id)
    if (!guests) return
    let left = bytes
    const order = Array.from(guests.keys()).sort(
      (one, other) => Number(other === first) - Number(one === first)
    )
    for (const guest of order) {
      const owes = guests.get(guest) ?? 0
      const back = Math.min(owes, left)
      charge(guest, -back)
      left -= back
      if (back === owes) guests.delete(guest)
      else guests.set(guest, owes - back)
    }
    if (guests.size === 0) owed.delete(id)
  }

  return {
    isEmpty: () => owed.size === 0,
    /**
     * Counts what changed with a guest's edit, or with the host's for null. What the host's app
     * makes for a guest's instances goes on counting for the guest: it is there now, and written as
     * the host's own, so a guest could have it make any amount. A text it writes counts for as
     * long as it is there, and is given back whoever takes it away.
     */
    settle(changes: readonly UnbuiltChange[], guestId: string | null) {
      for (const change of changes) {
        const { bytes, isGone, kind } = change
        const id = entryOf(change)
        if (bytes < 0 && (guestId !== null || isGone || kind === 'text'))
          giveBack(id, -bytes, guestId)
        if (isGone) owed.delete(id)
        if (bytes <= 0 || guestId === null) continue
        charge(guestId, bytes)
        const guests = owed.get(id) ?? new Map<string, number>()
        guests.set(guestId, (guests.get(guestId) ?? 0) + bytes)
        owed.set(id, guests)
      }
    }
  }
}
