import { compareCodeUnits } from '@open-pencil/std/strings'

import { createCanvasId } from '@/app/storage/id'

import type { DocumentVersion, VersionStore } from '../types'

/** Versions for this window only, where the browser has no IndexedDB. */
export function createMemoryVersionStore(): VersionStore {
  const versions = new Map<string, DocumentVersion>()
  const documents = new Map<string, Uint8Array>()
  const files = new Map<string, FileSystemFileHandle>()

  return {
    async list(documentId) {
      return [...versions.values()]
        .filter((version) => version.documentId === documentId)
        .toSorted((left, right) => compareCodeUnits(right.createdAt, left.createdAt))
    },
    async all() {
      return [...versions.values()]
    },
    async read(id) {
      return documents.get(id)?.slice() ?? null
    },
    async add(version, bytes) {
      versions.set(version.id, { ...version })
      documents.set(version.id, bytes.slice())
    },
    async edit(id, { name, description }) {
      const version = versions.get(id)
      if (!version) return null
      const edited = { ...version, name, description }
      versions.set(id, edited)
      return edited
    },
    async prune(select) {
      const chosen = new Set(select([...versions.values()]))
      const pruned = [...versions.values()].filter((version) => chosen.has(version.id))
      for (const { id } of pruned) {
        versions.delete(id)
        documents.delete(id)
      }
      return pruned
    },
    async reassign(from, to) {
      for (const [id, version] of versions) {
        if (version.documentId === from) versions.set(id, { ...version, documentId: to })
      }
    },
    async fileId(handle) {
      for (const [id, saved] of files) {
        const isSame = await saved.isSameEntry(handle).catch((error: unknown) => {
          console.warn('[Versions] A saved file could not be compared:', error)
          return false
        })
        if (isSame) return id
      }
      const id = `browser-file:${createCanvasId()}`
      files.set(id, handle)
      return id
    },
    async file(id) {
      return files.get(id) ?? null
    }
  }
}
