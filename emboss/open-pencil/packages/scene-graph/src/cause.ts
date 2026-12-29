/** What the person here does: by hand, by undoing, or through their assistant. */
export const OWN_EDIT = 'own'

/**
 * Who a change of the document goes back to: the person here, or, by their IDs, the others whose
 * changes the app follows by itself. None at all stands for others too, without saying which.
 */
export type WriteCause = typeof OWN_EDIT | ReadonlySet<string>

export const UNKNOWN_CAUSE: WriteCause = new Set<string>()

/**
 * Two causes behind the same change. What the person here causes would have come about anyway, so
 * it is theirs, whoever else is behind it.
 */
export function mergeCauses(one: WriteCause, other: WriteCause): WriteCause {
  if (one === OWN_EDIT || other === OWN_EDIT) return OWN_EDIT
  if (Array.from(other).every((id) => one.has(id))) return one
  return one.size === 0 ? other : new Set([...one, ...other])
}

/**
 * Whether something follows from what others changed, known by their IDs. Their own apps make what
 * goes with their changes, so this one only keeps up with it.
 */
export const isFollowing = (cause: WriteCause): cause is ReadonlySet<string> =>
  cause !== OWN_EDIT && cause.size > 0

/** The part of the graph that says why it changes. */
interface CausedGraph {
  readonly cause: WriteCause
  causedBy<T>(cause: WriteCause, write: () => T): T
}

/**
 * Remembers why something is put off, however often it is asked for meanwhile, so that it is done
 * for the same reasons once its time comes.
 */
export function createCauseKeeper() {
  let kept: WriteCause | null = null
  return {
    /** Adds what the graph changes for now. */
    add({ cause }: CausedGraph) {
      kept = kept === null ? cause : mergeCauses(kept, cause)
    },
    /** Every reason since this was last asked. */
    take(): WriteCause {
      const taken = kept ?? OWN_EDIT
      kept = null
      return taken
    }
  }
}
