import { createCanvasId } from '@/app/storage/id'

import { announceVersionsChanged } from './changes'
import {
  oldestAutomatic,
  VERSION_LIMITS,
  versionsOverLimits,
  type VersionLimits
} from './retention'
import { getVersionStore } from './store'
import type { DocumentVersion, VersionStore } from './types'

/** Storage is full, and deleting older automatic versions did not make enough room. */
export class VersionStorageFullError extends Error {
  constructor(options?: ErrorOptions) {
    super('There is no room left to keep versions on this computer', options)
    this.name = 'VersionStorageFullError'
  }
}

/** How often a write makes room and tries again: a disk that stays full must not cost them all. */
const FULL_STORAGE_RETRIES = 3

function isStorageFull(error: unknown): boolean {
  return error instanceof DOMException && error.name === 'QuotaExceededError'
}

async function addMakingRoom(
  store: VersionStore,
  version: DocumentVersion,
  bytes: Uint8Array
): Promise<void> {
  for (let retry = 0; ; retry++) {
    try {
      await store.add(version, bytes)
      return
    } catch (error) {
      if (!isStorageFull(error)) throw error
      if (retry === FULL_STORAGE_RETRIES) throw new VersionStorageFullError({ cause: error })
      const freed = await store.prune((versions) => oldestAutomatic(versions, version.size))
      if (freed.length === 0) throw new VersionStorageFullError({ cause: error })
    }
  }
}

/**
 * Keeps `bytes` as a version, then deletes the oldest automatic versions over the limits. Throws,
 * keeping nothing, when it cannot be stored.
 */
export async function keepVersion(
  input: Omit<DocumentVersion, 'id' | 'createdAt' | 'size'>,
  bytes: Uint8Array,
  {
    store = getVersionStore(),
    limits = VERSION_LIMITS
  }: { store?: VersionStore; limits?: VersionLimits } = {}
): Promise<DocumentVersion> {
  const version: DocumentVersion = {
    ...input,
    id: createCanvasId(),
    createdAt: new Date().toISOString(),
    size: bytes.byteLength
  }
  await addMakingRoom(store, version, bytes)
  // The version is in by now: failing to tidy up is no failure to keep it.
  await store
    .prune((versions) => versionsOverLimits(versions, version.id, limits))
    .catch((error: unknown) => {
      console.warn('[Versions] Could not delete old automatic versions:', error)
    })
  announceVersionsChanged()
  return version
}
