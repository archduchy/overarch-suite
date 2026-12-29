import type * as Y from 'yjs'

/** How far a copy of the document has the changes of each client. */
export type StateVector = ReadonlyMap<number, number>

/** The document at one time, as someone who has it then knows it. */
export interface Snapshot {
  readonly seen: StateVector
  /** How many removals the held layers had counted, which a state vector says nothing of. */
  readonly moment: number
}

/** What someone on the board is taken to know of its document, whichever of their clients asks. */
export interface Person {
  /** Whether a client is, or was, this person's. */
  isTheirs(clientId: number | undefined): boolean
  /** Whether they have what an item says: it is theirs, or it reached them. */
  readonly knows: (item: Y.Item | null | undefined) => boolean
  /** Whether they have heard of the removal counted as `moment`. */
  hasHeard: (moment: number) => boolean
  /** Notes that they have the document as it was at some time. */
  learn(snapshot: Snapshot): void
}

/** Whether a copy as far as `seen` has everything of one as far as `other`. */
export function covers(seen: StateVector, other: StateVector): boolean {
  for (const [client, clock] of other) if ((seen.get(client) ?? 0) < clock) return false
  return true
}

interface KnownPerson {
  readonly person: Person
  readonly clients: Set<number>
  forget: () => void
}

/** The people on a board by a key of their own; one is a stranger until `welcome` names a client. */
export function createPeople(snapshot: () => Snapshot) {
  const people = new Map<string | number, KnownPerson>()

  function createPerson(): KnownPerson {
    const clients = new Set<number>()
    const seen = new Map<number, number>()
    let heard = 0
    const person: Person = {
      isTheirs: (clientId) => clientId !== undefined && clients.has(clientId),
      knows(item) {
        if (!item) return false
        const { client, clock } = item.id
        return clients.has(client) || clock < (seen.get(client) ?? 0)
      },
      hasHeard: (moment) => moment <= heard,
      learn(now) {
        heard = Math.max(heard, now.moment)
        for (const [client, clock] of now.seen)
          if (clock > (seen.get(client) ?? 0)) seen.set(client, clock)
      }
    }
    return { person, clients, forget: () => seen.clear() }
  }

  return {
    /** Lets go of what someone knew who does not come back: how far they had each client's changes. */
    forget(key: string | number) {
      people.get(key)?.forget()
      people.delete(key)
    },
    /**
     * The person behind `key`, who from now on makes changes as `clientId`. A client that is new
     * starts from the document as it is; one that comes back after a break may still send what it
     * did before it heard of what others did meanwhile.
     */
    welcome: (key: string | number, clientId: number): Person => {
      let found = people.get(key)
      if (!found) {
        found = createPerson()
        people.set(key, found)
      }
      if (!found.clients.has(clientId)) {
        found.clients.add(clientId)
        found.person.learn(snapshot())
      }
      return found.person
    }
  }
}
