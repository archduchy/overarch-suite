import { expect, test } from 'bun:test'

import { createExitApproval } from '@/app/document/close/exit'

const noUnsavedDocuments = () => false
const unchanged = () => []

test('concurrent confirmations share one prompt run', async () => {
  let prompts = 0
  const approval = createExitApproval(
    async () => {
      prompts++
      await Promise.resolve()
      return true
    },
    noUnsavedDocuments,
    unchanged
  )

  const results = await Promise.all([approval.confirm(), approval.confirm(), approval.confirm()])

  expect(results).toEqual([true, true, true])
  expect(prompts).toBe(1)
  expect(approval.isApproved()).toBe(true)
})

test('a cancelled confirmation clears so the next request prompts again', async () => {
  let prompts = 0
  const approval = createExitApproval(
    async () => {
      prompts++
      return prompts > 1
    },
    noUnsavedDocuments,
    unchanged
  )

  expect(await approval.confirm()).toBe(false)
  expect(approval.isApproved()).toBe(false)
  expect(await approval.confirm()).toBe(true)
  expect(prompts).toBe(2)

  // Once approved, later requests never prompt.
  expect(await approval.confirm()).toBe(true)
  expect(prompts).toBe(2)
})

test('a failed confirmation retries instead of caching the rejection', async () => {
  let attempts = 0
  const approval = createExitApproval(
    async () => {
      attempts++
      if (attempts === 1) throw new Error('Write failed')
      return true
    },
    noUnsavedDocuments,
    unchanged
  )

  await expect(approval.confirm()).rejects.toThrow('Write failed')
  expect(approval.isApproved()).toBe(false)
  expect(await approval.confirm()).toBe(true)
  expect(attempts).toBe(2)
})

test('leaving asks first only while a document is unsaved and exit is not approved', async () => {
  let unsaved = false
  const approval = createExitApproval(
    async () => true,
    () => unsaved,
    unchanged
  )

  expect(approval.asksBeforeLeaving()).toBe(false)
  unsaved = true
  expect(approval.asksBeforeLeaving()).toBe(true)
  await approval.confirm()
  expect(approval.asksBeforeLeaving()).toBe(false)
})

test('what was agreed holds until something is done that would be lost', async () => {
  const documents: { id: string; revision: number }[] = [{ id: 'a', revision: 3 }]
  let unsaved = true
  let prompts = 0
  const approval = createExitApproval(
    async () => {
      prompts++
      return true
    },
    () => unsaved,
    () => documents.flatMap(({ id, revision }) => [id, revision])
  )
  await approval.confirm()
  // Left unsaved on purpose, and as it was then.
  expect([approval.holds(), approval.isApproved()]).toEqual([true, true])

  documents[0].revision++
  unsaved = false
  expect(approval.holds()).toBe(true)
  unsaved = true
  expect([approval.holds(), approval.isApproved()]).toEqual([false, false])
  await approval.confirm()
  expect([approval.holds(), prompts]).toEqual([true, 2])

  documents.push({ id: 'b', revision: 0 })
  expect(approval.holds()).toBe(false)
})
