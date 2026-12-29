import { hasOpenedFigArchive } from '@open-pencil/core/io/formats/fig'

import { getRecoveryStore } from '@/app/document/recovery/store'
import type { EditorStore } from '@/app/editor/session'
import { readFigBytes } from '@/app/tabs/open/fig'
import { openRecoveryIds } from '@/app/tabs/state'

import type { DocumentVersion, VersionStore } from './types'

/** The document each version kept before versions named it holds, read from the version itself. */
const readRoots = new Map<string, string | null>()

async function rootOf(
  version: DocumentVersion,
  versions: VersionStore,
  reader: EditorStore
): Promise<string | null> {
  if (version.rootId) return version.rootId
  const known = readRoots.get(version.id)
  if (known !== undefined) return known
  const bytes = await versions.read(version.id)
  let root: string | null = null
  if (bytes) {
    try {
      const graph = await readFigBytes(bytes, version.documentName)
      root = graph.rootId
      reader.releaseGraphResources(graph)
    } catch (error) {
      console.warn('[Versions] Could not read which document a version is of:', error)
    }
  }
  readRoots.set(version.id, root)
  return root
}

/**
 * The newest version of the file `store` was opened from that was made while the file was open
 * beside another copy of its document, and whose own recovery copy is gone: nothing but the
 * file's name and the document in it leads to that history any more. Null when there is none.
 */
export async function findLostVersion(
  store: EditorStore,
  versions: VersionStore
): Promise<DocumentVersion | null> {
  if (!hasOpenedFigArchive(store.graph)) return null
  const { rootId } = store.graph
  const { documentName } = store.state
  const held = openRecoveryIds()
  for (const { id } of await getRecoveryStore().list()) held.add(id)
  const newest = new Map<string, DocumentVersion>()
  for (const version of await versions.all()) {
    const { documentId } = version
    if (!documentId.startsWith('recovery:') || version.documentName !== documentName) continue
    if (held.has(documentId.slice('recovery:'.length))) continue
    const before = newest.get(documentId)
    if (!before || before.createdAt < version.createdAt) newest.set(documentId, version)
  }
  const latestFirst = [...newest.values()].toSorted(
    (left, right) => Date.parse(right.createdAt) - Date.parse(left.createdAt)
  )
  for (const version of latestFirst) {
    if ((await rootOf(version, versions, store)) === rootId) return version
  }
  return null
}
