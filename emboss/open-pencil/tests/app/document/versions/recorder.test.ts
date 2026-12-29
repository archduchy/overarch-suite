import { afterEach, describe, expect, test } from 'bun:test'

import { noop } from 'es-toolkit'
import { nextTick, ref } from 'vue'

import { createVersionRecorder, type VersionRecorder } from '@/app/document/versions/recorder'
import type { VersionReason } from '@/app/document/versions/types'

import { later } from '#tests/helpers/async'

const TIMING = { interval: 40, quiet: 10, overdue: 40 }
/** A last version that stays recent however slowly the test runs. */
const JUST_NOW = Date.now() + 60_000

let recorder: VersionRecorder | undefined
afterEach(() => recorder?.dispose())

function record(options: { latest?: number | null; fail?: () => boolean } = {}) {
  const editedAt = ref<number | null>(null)
  const kept: VersionReason[] = []
  const results: unknown[] = []
  let replaced: () => void = noop
  recorder = createVersionRecorder({
    editedAt: () => editedAt.value,
    isEnabled: () => true,
    onReplaced: (listener) => {
      replaced = listener
      return noop
    },
    capture: async () => new Uint8Array([1]),
    captureOpened: async () => new Uint8Array([0]),
    latestAt: async () => options.latest ?? null,
    keep: async (_bytes, reason) => {
      if (options.fail?.()) throw new Error('Storage is broken')
      kept.push(reason)
    },
    onResult: (error) => results.push(error),
    timing: TIMING
  })
  return {
    kept,
    results,
    edit: async () => {
      editedAt.value = Math.max(Date.now(), (editedAt.value ?? 0) + 1)
      await nextTick()
      await recorder?.settled()
    },
    replace: () => {
      editedAt.value = null
      replaced()
    }
  }
}

describe('automatic versions', () => {
  test('an unedited document makes none', async () => {
    const { kept } = record()
    await later(120)
    expect(kept).toEqual([])
  })

  test('the first edit keeps the opened file, and editing keeps the document once a while', async () => {
    const { kept, edit } = record()
    await edit()
    expect(kept).toEqual(['opened'])
    await edit()
    await later(120)
    expect(kept).toEqual(['opened', 'edited'])
    await later(120)
    expect(kept).toEqual(['opened', 'edited'])
  })

  test('editing without a pause still gets one', async () => {
    const { kept, edit } = record({ latest: JUST_NOW })
    const end = Date.now() + 300
    while (Date.now() < end) {
      await edit()
      await later(1)
    }
    expect(kept).toContain('edited')
  })

  test('a file reopened soon after its last version is not kept again', async () => {
    const { kept, edit } = record({ latest: JUST_NOW })
    await edit()
    expect(kept).toEqual([])
  })

  test('a failure reaches no edit, is reported, and is tried again', async () => {
    let failing = true
    const { kept, results, edit } = record({ latest: Date.now(), fail: () => failing })
    await edit()
    await later(80)
    expect(results[0]).toBeInstanceOf(Error)
    failing = false
    await later(120)
    expect(kept).toEqual(['edited'])
    expect(results.at(-1)).toBeNull()
  })

  test('a version waiting for a document replaced meanwhile is dropped', async () => {
    const { kept, edit, replace } = record({ latest: JUST_NOW })
    await edit()
    replace()
    await later(120)
    expect(kept).toEqual([])
  })
})
