import { afterEach, expect, test } from 'bun:test'

import { isEqual } from 'es-toolkit'

import { exportFigFile, parseFigFile, populateAllFigPages } from '@open-pencil/core/io/formats/fig'
import type { SceneGraph } from '@open-pencil/scene-graph'
import { expectDefined } from '@open-pencil/test-support/assert'

import { openGuestBoard } from '@/app/collab/hosting/guest'
import { makeRoom, type HostedBoard } from '@/app/collab/hosting/host'

import { createHostedBoards } from '#tests/helpers/collab/hosted-boards'
import { BLACK, furnishedBoard } from '#tests/helpers/collab/own-writes'
import { REACTIONS } from '#tests/helpers/collab/reactions'
import { until } from '#tests/helpers/collab/until'
import { clearToasts } from '#tests/helpers/toasts'

const boards = createHostedBoards()
afterEach(async () => {
  await boards.close()
  clearToasts()
})

/** What is this device's own of a layer, or measured anew once its page is laid out. */
const OWN_FIELDS: ReadonlySet<string> = new Set([
  'textPicture',
  'derivedTextGlyphs',
  'derivedTextHeight',
  'source'
])

/** Which fields of which layers one of them has otherwise than the host. */
function unlike(host: SceneGraph, other: SceneGraph): string[] {
  const found: string[] = []
  for (const mine of host.getAllNodes()) {
    const theirs = other.getNode(mine.id)
    if (!theirs) found.push(`${mine.id} is missing`)
    else
      for (const [field, value] of Object.entries(mine))
        if (!OWN_FIELDS.has(field) && !isEqual(value, Reflect.get(theirs, field)))
          found.push(`${mine.id}.${field}`)
  }
  return found
}

/** Someone opens the board with the app now; what they still see otherwise than `mine` in the end. */
async function missedBy(board: HostedBoard, name: string, mine: SceneGraph) {
  const { guest, invite } = await boards.letIn(board, name)
  const { store } = expectDefined(
    openGuestBoard(guest, invite, () => undefined),
    'board'
  )
  await until(() => store.graph.getNode('leaf') !== undefined)
  // How long it takes to arrive and be worked out depends on what else this computer does.
  for (let tries = 0; tries < 50 && unlike(mine, store.graph).length > 0; tries++) {
    await Bun.sleep(100)
  }
  return unlike(mine, store.graph)
}

/** Their layers are made anew as a file opens. */
const MADE_ANEW = new Set(['CONNECTOR', 'INSTANCE'])
const BASES = new Set(['CANVAS', 'DOCUMENT'])

/** The names, texts and places of a document's layers, whose IDs a file gives anew. */
const outline = (graph: SceneGraph) =>
  [...graph.getAllNodes()]
    .filter(
      ({ type, parentId }) =>
        !BASES.has(type) && !MADE_ANEW.has(graph.getNode(parentId ?? '')?.type ?? '')
    )
    .map(({ name, text, x, y, width, height }) =>
      JSON.stringify([name, text, ...[x, y, width, height].map(Math.round)])
    )
    .toSorted()

test('someone new, the file and a board opened anew have all that follows from a guest’s changes', async () => {
  const { store, board, doc, put, quiet, isRefused } = await furnishedBoard(boards, 'a')
  for (const [first, step] of Object.values(REACTIONS)) {
    doc.transact(() => first(put))
    for (let index = 0; index < 3; index++) doc.transact(() => step(put, index))
  }
  // A paint edited by hand shows that until its variable changes again, which is said last here.
  put.setValue('color', 'two', { ...BLACK, g: 1 })
  await quiet()
  expect(isRefused()).toBe(false)
  expect(await missedBy(board, 'Ben', store.graph)).toEqual([])

  const opened = await parseFigFile((await exportFigFile(store.graph)).slice().buffer)
  populateAllFigPages(opened)
  expect(outline(opened)).toEqual(outline(store.graph))

  await makeRoom(store)
  await until(() => board.host.state().people.length > 0)
  expect(await missedBy(board, 'Cem', store.graph)).toEqual([])
  // It takes 9 seconds.
}, 26_000)
