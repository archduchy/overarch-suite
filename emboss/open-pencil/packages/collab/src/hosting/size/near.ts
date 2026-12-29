/** A size counts as near its limit from the first on, and no longer below the second. */
export const NEARLY_FULL = { from: 0.8, until: 0.7 } as const
/** The same for being full. */
export const FULL = { from: 1, until: 0.95 } as const

/**
 * Follows sizes coming near their limits, where 1 is the limit. What it returns takes a name for a
 * size and how large it is, and says whether it has just come near: once, until it falls again.
 */
export function createNearWatch({ from, until }: { from: number; until: number } = NEARLY_FULL): (
  name: string,
  size: number
) => boolean {
  const near = new Set<string>()
  return (name, size) => {
    if (size < until) near.delete(name)
    if (size < from || near.has(name)) return false
    near.add(name)
    return true
  }
}
