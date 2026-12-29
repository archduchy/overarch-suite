import { storageProfileId, type StorageLocation } from '@/app/integrations/storage'

/** A place Save to can put a document, such as the storage bucket. */
export type SaveDestination = {
  /** Tells destinations apart, as the dialog's choice. */
  key: string
  location: StorageLocation
  /** What the person picks, such as the bucket's name. */
  label: string
}

/** The dialog's key for a location: the provider, then the profile and container it names. */
export function saveDestinationKey(location: StorageLocation): string {
  return [location.providerId, storageProfileId(location), location.containerId ?? ''].join('/')
}

/**
 * Where Save to starts: the place saved to last, else the first, and whether to ask before
 * saving. With one place, Save to saves without asking.
 */
export function initialSaveChoice(
  destinations: SaveDestination[],
  lastKey: string
): { chosen: string; ask: boolean } {
  const first = destinations.find(({ key }) => key === lastKey) ?? destinations.at(0)
  return { chosen: first?.key ?? '', ask: destinations.length > 1 }
}

/** Why a save did not reach its destination. */
export type SaveFailure = { reason: 'offline' | 'unavailable' }

export type SaveToState =
  | { kind: 'ready' }
  | { kind: 'saving'; sentBytes: number; totalBytes: number }
  | ({ kind: 'error' } & SaveFailure)
