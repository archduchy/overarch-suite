import { normalize } from 'pathe'

import type { DocumentSourceIdentity } from '@/app/document/io/types'

type IdentitySource = {
  getSourceIdentity: () => DocumentSourceIdentity
}

type IdentifiedTab = {
  store: IdentitySource
}

export function hasFileIdentity(identity: DocumentSourceIdentity): boolean {
  return !!(identity.handle || identity.path)
}

const WINDOWS_PATH = /^(?:[a-z]:|[\\/]{2})/i

/** Whether two paths name one file: Windows reads capitals and either slash alike. */
export function pathsMatch(first: string, second: string): boolean {
  if (first === second) return true
  if (!WINDOWS_PATH.test(first) || !WINDOWS_PATH.test(second)) return false
  return normalize(first).toLowerCase() === normalize(second).toLowerCase()
}

/** Whether two file handles are the same file, as the browser tells; false when it can't say. */
export async function handlesMatch(
  first: FileSystemFileHandle | null,
  second: FileSystemFileHandle | null
): Promise<boolean> {
  if (!first || !second) return false
  if (first === second) return true
  try {
    return await first.isSameEntry(second)
  } catch {
    return false
  }
}

export async function fileIdentitiesMatch(
  first: DocumentSourceIdentity,
  second: DocumentSourceIdentity
): Promise<boolean> {
  if (first.path && second.path && pathsMatch(first.path, second.path)) return true
  return handlesMatch(first.handle, second.handle)
}

export async function findTabByFileIdentity<T extends IdentifiedTab>(
  tabs: readonly T[],
  identity: DocumentSourceIdentity
): Promise<T | null> {
  if (!hasFileIdentity(identity)) return null
  for (const tab of tabs) {
    const storedIdentity = tab.store.getSourceIdentity()
    if (
      (await fileIdentitiesMatch(storedIdentity, identity)) &&
      tab.store.getSourceIdentity() === storedIdentity
    ) {
      return tab
    }
  }
  return null
}
