import type { DBSchema } from 'idb'

import { compareCodeUnits } from '@open-pencil/std/strings'

import { createCanvasId } from '@/app/storage/id'
import {
  APP_DATABASE_NAMES,
  binaryStorage,
  connectAppDatabase,
  defineAppDatabase,
  readStoredBinary,
  type StoredBinary
} from '@/app/storage/idb'

import type { DocumentVersion, VersionStore } from '../types'

interface VersionsDatabase extends DBSchema {
  versions: { key: string; value: DocumentVersion; indexes: { document: string } }
  documents: { key: string; value: StoredBinary }
  files: { key: string; value: FileSystemFileHandle }
}

const versionsDatabase = defineAppDatabase<VersionsDatabase>({
  name: APP_DATABASE_NAMES.versions,
  version: 1,
  callbacks: {
    upgrade(database) {
      database
        .createObjectStore('versions', { keyPath: 'id' })
        .createIndex('document', 'documentId')
      database.createObjectStore('documents')
      database.createObjectStore('files')
    }
  }
})

const FILE_IDENTITY_LOCK = 'open-pencil-version-file-identity'

export function createIdbVersionStore(): VersionStore {
  const database = connectAppDatabase(versionsDatabase)

  /** The saved id of the file `handle` names, or a new one. */
  async function fileId(handle: FileSystemFileHandle): Promise<string> {
    const db = await database.open()
    const transaction = db.transaction('files')
    const [ids, handles] = await Promise.all([
      transaction.store.getAllKeys(),
      transaction.store.getAll(),
      transaction.done
    ])
    // `isSameEntry` is asynchronous, so it runs outside the transaction it would end.
    for (const [index, saved] of handles.entries()) {
      const isSame = await saved.isSameEntry(handle).catch((error: unknown) => {
        console.warn('[Versions] A saved file could not be compared:', error)
        return false
      })
      if (isSame) return ids[index]
    }
    const id = `browser-file:${createCanvasId()}`
    await db.put('files', handle, id)
    return id
  }

  return {
    async list(documentId) {
      const rows = await (await database.open()).getAllFromIndex('versions', 'document', documentId)
      return rows.toSorted((left, right) => compareCodeUnits(right.createdAt, left.createdAt))
    },

    async all() {
      return (await database.open()).getAll('versions')
    },

    async read(id) {
      return readStoredBinary(await (await database.open()).get('documents', id))
    },

    async add(version, bytes) {
      const db = await database.open()
      const storeBinary = await binaryStorage()
      // One transaction: a version without its document, or the reverse, is never left behind.
      const transaction = db.transaction(['versions', 'documents'], 'readwrite')
      await Promise.all([
        transaction.objectStore('versions').add(version),
        transaction.objectStore('documents').add(storeBinary(bytes), version.id),
        transaction.done
      ])
    },

    async edit(id, { name, description }) {
      const transaction = (await database.open()).transaction('versions', 'readwrite')
      const version = await transaction.store.get(id)
      const edited = version ? { ...version, name, description } : null
      if (edited) await transaction.store.put(edited)
      await transaction.done
      return edited
    },

    async prune(select) {
      const db = await database.open()
      const transaction = db.transaction(['versions', 'documents'], 'readwrite')
      const versions = transaction.objectStore('versions')
      const rows = await versions.getAll()
      const chosen = new Set(select(rows))
      const pruned = rows.filter((version) => chosen.has(version.id))
      await Promise.all([
        ...pruned.flatMap(({ id }) => [
          versions.delete(id),
          transaction.objectStore('documents').delete(id)
        ]),
        transaction.done
      ])
      return pruned
    },

    async reassign(from, to) {
      const transaction = (await database.open()).transaction('versions', 'readwrite')
      const rows = await transaction.store.index('document').getAll(from)
      await Promise.all([
        ...rows.map((version) => transaction.store.put({ ...version, documentId: to })),
        transaction.done
      ])
    },

    // Two windows opening one file at once agree on its id.
    fileId: (handle) => navigator.locks.request(FILE_IDENTITY_LOCK, () => fileId(handle)),

    async file(id) {
      return (await (await database.open()).get('files', id)) ?? null
    }
  }
}
