import 'fake-indexeddb/auto'
import { describe, expect, test } from 'bun:test'

import { keepVersion, VersionStorageFullError } from '@/app/document/versions/keep'
import {
  AUTOMATIC_VERSION_MAX_BYTES,
  oldestAutomatic,
  VERSION_STORAGE_BUDGET,
  versionsOverLimits
} from '@/app/document/versions/retention'
import { createIdbVersionStore } from '@/app/document/versions/store/idb'
import { createMemoryVersionStore } from '@/app/document/versions/store/memory'
import type { DocumentVersion, VersionStore } from '@/app/document/versions/types'
import { createCanvasId } from '@/app/storage/id'

let clock = Date.parse('2026-01-01T00:00:00Z')

function version(overrides: Partial<DocumentVersion> = {}): DocumentVersion {
  clock += 1000
  return {
    id: createCanvasId(),
    documentId: 'file:a',
    documentName: 'A',
    createdAt: new Date(clock).toISOString(),
    name: null,
    description: '',
    reason: 'edited',
    size: 10,
    ...overrides
  }
}

const input = (name: string | null = null, documentId = 'file:a') => ({
  documentId,
  documentName: 'A',
  name,
  description: '',
  reason: 'edited' as const
})

/** A store on a disk holding `capacity` bytes, which fails a write over it as a browser does. */
function smallDisk(capacity: number): VersionStore {
  const store = createMemoryVersionStore()
  return {
    ...store,
    async add(added, bytes) {
      let used = 0
      await store.prune((versions) => {
        used = versions.reduce((sum, entry) => sum + entry.size, 0)
        return []
      })
      if (used + bytes.byteLength > capacity) {
        throw new DOMException('Storage full', 'QuotaExceededError')
      }
      await store.add(added, bytes)
    }
  }
}

describe('version limits', () => {
  const limits = { budget: 50, automaticFloor: 20, perDocument: 3 }

  test('drops the oldest automatic versions over the budget, never a named one', () => {
    const named = version({ name: 'Keep', size: 20 })
    const old = version()
    const next = version({ documentId: 'file:b' })
    const third = version()
    const newest = version({ size: 15 })
    const all = [newest, named, third, old, next]
    expect(versionsOverLimits(all, newest.id, limits)).toEqual([old.id, next.id])
  })

  test('keeps the newest even when it alone is over, and room beside many named ones', () => {
    const named = version({ name: 'Big', size: 500 })
    const newest = version({ size: 90 })
    expect(versionsOverLimits([named, newest], newest.id, limits)).toEqual([])
    const small = [version(), version()]
    expect(versionsOverLimits([named, ...small], small[1].id, limits)).toEqual([])
  })

  test('bounds one document so it does not crowd out another', () => {
    const other = version({ documentId: 'file:b', size: 1 })
    const own = [1, 2, 3, 4, 5].map(() => version({ size: 1 }))
    expect(versionsOverLimits([other, ...own], own[4].id, limits)).toEqual([own[0].id, own[1].id])
  })

  test('the largest automatic version leaves those of other documents beside many named ones', () => {
    const named = version({ name: 'Big', size: VERSION_STORAGE_BUDGET })
    const others = [version({ documentId: 'file:b' }), version({ documentId: 'file:c' })]
    const large = version({ size: AUTOMATIC_VERSION_MAX_BYTES })
    expect(versionsOverLimits([named, ...others, large], large.id)).toEqual([])
  })

  test('frees only as many of the oldest as are needed', () => {
    const [first, second, third] = [version(), version(), version()]
    expect(oldestAutomatic([third, second, first], 15)).toEqual([first.id, second.id])
    expect(oldestAutomatic([version({ name: 'Named' })], 15)).toEqual([])
  })
})

describe('keeping versions on a full disk', () => {
  test('makes room from the oldest automatic versions and keeps every named one', async () => {
    const store = smallDisk(30)
    const named = await keepVersion(input('Milestone'), new Uint8Array(10), { store })
    const first = await keepVersion(input(null, 'file:b'), new Uint8Array(10), { store })
    await keepVersion(input(), new Uint8Array(10), { store })
    const last = await keepVersion(input('Second'), new Uint8Array(10), { store })
    expect((await store.list('file:a')).map(({ id }) => id)).toContain(named.id)
    expect((await store.list('file:a')).map(({ id }) => id)).toContain(last.id)
    expect(await store.read(first.id)).toBeNull()
  })

  test('fails without deleting named versions when only they are left', async () => {
    const store = smallDisk(20)
    await keepVersion(input('One'), new Uint8Array(10), { store })
    await keepVersion(input('Two'), new Uint8Array(10), { store })
    await expect(keepVersion(input('Three'), new Uint8Array(10), { store })).rejects.toBeInstanceOf(
      VersionStorageFullError
    )
    expect(await store.list('file:a')).toHaveLength(2)
  })

  test('stops emptying the history when making room does not help', async () => {
    const memory = createMemoryVersionStore()
    for (let index = 0; index < 10; index++) {
      await keepVersion(input(), new Uint8Array(10), { store: memory })
    }
    const stuck: VersionStore = {
      ...memory,
      add: () => Promise.reject(new DOMException('Storage full', 'QuotaExceededError'))
    }
    await expect(keepVersion(input(), new Uint8Array(10), { store: stuck })).rejects.toThrow()
    expect(await memory.list('file:a')).toHaveLength(7)
  })
})

describe('the IndexedDB store', () => {
  test('keeps versions for a window that opens the document later, newest first', async () => {
    const documentId = `file:${createCanvasId()}`
    const store = createIdbVersionStore()
    const first = version({ documentId })
    const second = version({ documentId, name: 'Named' })
    await store.add(first, new Uint8Array([1]))
    await store.add(second, new Uint8Array([2]))
    const reopened = createIdbVersionStore()
    expect(await reopened.list(documentId)).toEqual([second, first])
    expect(await reopened.read(first.id)).toEqual(new Uint8Array([1]))
  })

  test('two windows adding at once keep both, and a repeated id changes nothing', async () => {
    const documentId = `file:${createCanvasId()}`
    const [left, right] = [createIdbVersionStore(), createIdbVersionStore()]
    const [a, b] = [version({ documentId }), version({ documentId })]
    await Promise.all([left.add(a, new Uint8Array([1])), right.add(b, new Uint8Array([2]))])
    expect(await left.list(documentId)).toHaveLength(2)
    await expect(right.add(a, new Uint8Array([9]))).rejects.toThrow()
    expect(await left.read(a.id)).toEqual(new Uint8Array([1]))
  })

  test('a version named in one window is not pruned by another', async () => {
    const documentId = `file:${createCanvasId()}`
    const [left, right] = [createIdbVersionStore(), createIdbVersionStore()]
    const kept = version({ documentId })
    await left.add(kept, new Uint8Array([1]))
    await left.edit(kept.id, { name: 'Named', description: 'Why' })
    const pruned = await right.prune((versions) => oldestAutomatic(versions, 1e9))
    expect(pruned.map(({ id }) => id)).not.toContain(kept.id)
    expect((await right.list(documentId))[0]).toMatchObject({ name: 'Named', description: 'Why' })
  })

  test('deletes a version with its document, and moves versions to another identity', async () => {
    const [from, to] = [`document:${createCanvasId()}`, `file:${createCanvasId()}`]
    const store = createIdbVersionStore()
    const [gone, moved] = [version({ documentId: from }), version({ documentId: from })]
    await store.add(gone, new Uint8Array([1]))
    await store.add(moved, new Uint8Array([2]))
    await store.prune(() => [gone.id])
    expect(await store.read(gone.id)).toBeNull()
    await store.reassign(from, to)
    expect(await store.list(from)).toEqual([])
    expect((await store.list(to)).map(({ id }) => id)).toEqual([moved.id])
  })
})
