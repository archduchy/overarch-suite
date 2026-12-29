import { sumBy } from 'es-toolkit'

import { compareCodeUnits } from '@open-pencil/std/strings'

import type { DocumentVersion } from './types'

const MIB = 1024 * 1024

/** What every document's versions may take together before the oldest automatic ones go. */
export const VERSION_STORAGE_BUDGET = 500 * MIB
/** How many automatic versions one document keeps, so one never crowds out the others. */
export const AUTOMATIC_VERSIONS_PER_DOCUMENT = 100
/** A document over this gets no automatic versions: a few would push out all the others. */
export const AUTOMATIC_VERSION_MAX_BYTES = 125 * MIB
/**
 * What automatic versions keep however much the named ones take: twice the largest, so that one
 * large document leaves as much again for the versions of the others.
 */
export const AUTOMATIC_STORAGE_FLOOR = 2 * AUTOMATIC_VERSION_MAX_BYTES

export type VersionLimits = { budget: number; automaticFloor: number; perDocument: number }

export const VERSION_LIMITS: VersionLimits = {
  budget: VERSION_STORAGE_BUDGET,
  automaticFloor: AUTOMATIC_STORAGE_FLOOR,
  perDocument: AUTOMATIC_VERSIONS_PER_DOCUMENT
}

export function isAutomatic(version: DocumentVersion): boolean {
  return version.name === null
}

/** Automatic versions, oldest first, without the one just made. Named ones are never here. */
function prunable(versions: readonly DocumentVersion[], keep: string): DocumentVersion[] {
  return versions
    .filter((version) => isAutomatic(version) && version.id !== keep)
    .toSorted((left, right) => compareCodeUnits(left.createdAt, right.createdAt))
}

/** The automatic versions over the limits, oldest first; never a named one, nor `keep`. */
export function versionsOverLimits(
  versions: readonly DocumentVersion[],
  keep: string,
  limits: VersionLimits = VERSION_LIMITS
): string[] {
  const pruned: string[] = []
  const automatic = versions.filter(isAutomatic)
  const counts = new Map<string, number>()
  for (const { documentId } of automatic) counts.set(documentId, (counts.get(documentId) ?? 0) + 1)
  let bytes = sumBy(automatic, (version) => version.size)
  const named = sumBy(versions, (version) => version.size) - bytes
  const room = Math.max(limits.budget - named, limits.automaticFloor)
  for (const version of prunable(versions, keep)) {
    const count = counts.get(version.documentId) ?? 0
    if (count <= limits.perDocument && bytes <= room) continue
    pruned.push(version.id)
    counts.set(version.documentId, count - 1)
    bytes -= version.size
  }
  return pruned
}

/** The oldest automatic versions that together free `bytes`, or all of them when they can't. */
export function oldestAutomatic(versions: readonly DocumentVersion[], bytes: number): string[] {
  const freed: string[] = []
  let left = bytes
  for (const version of prunable(versions, '')) {
    if (left <= 0) break
    freed.push(version.id)
    left -= version.size
  }
  return freed
}
