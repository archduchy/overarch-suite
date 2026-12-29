import { afterEach, describe, expect, test } from 'bun:test'

import { expectDefined } from '@open-pencil/test-support/assert'

import { openGuestBoard } from '@/app/collab/hosting/guest'
import type { EditorStore } from '@/app/editor/active-store'
import { toast } from '@/app/shell/ui'

import { createHostedBoards } from '#tests/helpers/collab/hosted-boards'
import { until } from '#tests/helpers/collab/until'
import { clearToasts } from '#tests/helpers/toasts'

const { hostCard, letIn, close } = createHostedBoards()

afterEach(async () => {
  await close()
  clearToasts()
})

const messages = () => toast.toasts.value.map(({ message }) => message)

/** Ana on Dana's board, with a card that both show. */
async function withGuest() {
  const { store: host, card, board } = await hostCard()
  const { guest, invite } = await letIn(board, 'Ana')
  const joined = expectDefined(
    openGuestBoard(guest, invite, () => undefined),
    'board'
  )
  const { store } = joined
  await until(() => store.graph.getNode(card.id) !== undefined && guest.room() !== null)
  const reloads: string[] = []
  guest.onReload((reason) => reloads.push(reason))
  const x = (of: EditorStore) => of.graph.getNode(card.id)?.x
  const setRole = async (role: 'view' | 'edit') => {
    board.host.setRole(board.host.state().people[0].id, role)
    await until(() => joined.me.value.role === role)
  }
  return { host, store, card, reloads, x, setRole }
}

describe('a guest who may only view from now on', () => {
  test('has the step of a drag undone that was still to be sent, and is told', async () => {
    const { host, store, card, reloads, x, setRole } = await withGuest()
    // The first step goes at once; the next one waits.
    store.graph.updateNode(card.id, { x: 5 })
    await until(() => x(host) === 5)
    // The first step sent of a large edit makes the next one wait the longest.
    store.graph.updateNode(card.id, { name: 'n'.repeat(60_000) })
    await until(() => host.graph.getNode(card.id)?.name.length === 60_000)
    clearToasts()
    store.graph.updateNode(card.id, { x: 90 })
    expect(x(host)).toBe(5)
    await setRole('view')

    expect(x(store)).toBe(5)
    expect(messages()).toHaveLength(1)
    expect(messages()[0]).toContain('Your last change was undone')
    await Bun.sleep(600)
    expect(reloads).toEqual([])
    expect(x(host)).toBe(5)

    // Allowed to edit again, it goes on from what everyone has.
    await setRole('edit')
    store.graph.updateNode(card.id, { x: 7 })
    await until(() => x(host) === 7)
    expect(reloads).toEqual([])
  })

  test('is told of nothing undone when all had been sent', async () => {
    const { host, store, card, reloads, x, setRole } = await withGuest()
    store.graph.updateNode(card.id, { x: 5 })
    await until(() => x(host) === 5)
    clearToasts()
    await setRole('view')
    expect(messages()).toHaveLength(1)
    expect(messages()[0]).not.toContain('undone')
    expect([x(store), x(host)]).toEqual([5, 5])
    expect(reloads).toEqual([])
  })
})
