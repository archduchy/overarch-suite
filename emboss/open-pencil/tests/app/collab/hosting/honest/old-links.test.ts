/**
 * Layers of older files that name a component although they are no instance, such as detached
 * ones: guests copy, paste, delete and undo them like any other, and the host's document and the
 * file saved of it stay as they were.
 */
import { afterEach, expect, test } from 'bun:test'

import { exportFigFile } from '@open-pencil/core/io/formats/fig'
import { isInstanceLayerId } from '@open-pencil/scene-graph/instances'
import { expectDefined } from '@open-pencil/test-support/assert'

import { hostBoard } from '@/app/collab/hosting/host'
import type { EditorStore } from '@/app/editor/session'
import { createTab } from '@/app/tabs'

import { endBoards, shared } from '#tests/helpers/collab/honest/board'
import { createHostedBoards } from '#tests/helpers/collab/hosted-boards'

afterEach(endBoards)

/** A component, an instance of it, and a frame and a text that name a component's layers. */
function old(store: EditorStore) {
  const { graph } = store
  const page = store.state.currentPageId
  const card = graph.createNode('COMPONENT', page, { name: 'Card', width: 80, height: 40 })
  const title = graph.createNode('TEXT', card.id, { name: 'Title', text: 'Hi', width: 40 })
  const inst = expectDefined(graph.createInstance(card.id, page, { name: 'Inst', y: 200 }), 'inst')
  const frame = graph.createNode('FRAME', page, { name: 'Old', y: 400, componentId: card.id })
  const text = graph.createNode('TEXT', frame.id, {
    name: 'Old text',
    text: 'old',
    width: 40,
    componentId: title.id
  })
  return { card: card.id, inst: inst.id, frame: frame.id, text: text.id }
}

const linked = ({ graph }: EditorStore) =>
  [...graph.getAllNodes()].filter(
    ({ id, type, componentId }) =>
      type !== 'INSTANCE' && componentId !== null && !isInstanceLayerId(id)
  )

test('a guest copies, pastes, deletes and brings back such a layer', async () => {
  const { host, guest, made, refused, settle } = await shared(old)
  expect(linked(guest)).toEqual([])
  expect(guest.graph.getNode(made.inst)?.componentId).toBe(made.card)
  const named = (store: EditorStore) =>
    [...store.graph.getAllNodes()].filter(({ name }) => name === 'Old' || name === 'Old text')
      .length

  guest.updateNodeWithUndo(made.frame, { x: 9 }, 'Move')
  await settle()
  expect(host.graph.getNode(made.frame)?.x).toBe(9)

  for (const [id, count] of [
    [made.frame, 4],
    [made.text, 5]
  ] as const) {
    guest.select([id])
    const { snapshot } = await guest.prepareCopy()
    await guest.pasteSnapshot(expectDefined(snapshot, 'snapshot'))
    await settle()
    expect([named(guest), named(host)]).toEqual([count, count])
  }
  guest.undoAction()
  await settle()
  expect(named(host)).toBe(4)

  guest.select([made.frame])
  guest.deleteSelected()
  await settle()
  expect(host.graph.getNode(made.frame)).toBeUndefined()
  guest.undoAction()
  await settle()
  expect(host.graph.getNode(made.text)?.text).toBe('old')

  // The host's own steps bring none of it back to guests either.
  host.select([made.frame])
  host.duplicateSelected()
  host.deleteSelected()
  host.undoAction()
  await settle()
  expect(linked(guest)).toEqual([])
  expect(refused).toEqual([])
}, 30_000)

test('one detached while someone else swaps it is the same for everyone after later edits', async () => {
  const { host, guest, made, settle } = await shared((store) => {
    const { graph } = store
    const page = store.state.currentPageId
    const other = graph.createNode('COMPONENT', page, { name: 'Other', x: 300, width: 40 }).id
    const { card } = old(store)
    const more = Array.from({ length: 8 }, () => graph.createInstance(card, page, { y: 600 })?.id)
    return { other, copies: more.map((id) => expectDefined(id, 'copy')) }
  })
  // Whose change of a field stays is up to the room, so each of the two does both.
  made.copies.forEach((id, index) => {
    const [first, second] = index % 2 ? [host, guest] : [guest, host]
    first.select([id])
    first.detachInstance()
    second.swapInstances([id], made.other)
  })
  await settle()
  const all = (store: EditorStore) =>
    made.copies.map((id) => {
      const { type, componentId, x } = expectDefined(store.graph.getNode(id), 'copy')
      return [type, componentId, x]
    })
  expect(all(guest)).toEqual(all(host))
  for (const store of [host, guest]) {
    for (const id of made.copies) store.updateNodeWithUndo(id, { x: 7 }, 'Move')
    await settle()
    expect(all(guest)).toEqual(all(host))
  }
}, 30_000)

test('hosting changes neither the document nor the file saved of it', async () => {
  const { store } = createTab()
  const made = old(store)
  const before = await exportFigFile(store.graph)
  const { services } = createHostedBoards()
  expectDefined(await hostBoard(store, services), 'board')
  expect(store.graph.getNode(made.frame)?.componentId).toBe(made.card)
  expect(Buffer.from(await exportFigFile(store.graph)).equals(Buffer.from(before))).toBe(true)
  // Nor does the link say anything there: without it, the file is the same.
  for (const id of [made.frame, made.text]) store.graph.updateNode(id, { componentId: null })
  expect(Buffer.from(await exportFigFile(store.graph)).equals(Buffer.from(before))).toBe(true)
}, 30_000)
