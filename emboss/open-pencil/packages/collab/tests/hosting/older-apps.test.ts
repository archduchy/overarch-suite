import { expect, test } from 'bun:test'

import { createOlderApps } from '#collab/hosting/host/older-apps'
import { COLLAB_ACTIONS } from '#collab/room/protocol'
import * as Y from 'yjs'

const OLD = { id: 'old', takesLargeBoards: false }
const NEW = { id: 'new', takesLargeBoards: true }

/** A board's document and what goes to its guests when something in it changes. */
function board() {
  const sent: string[] = []
  const apps = createOlderApps<typeof OLD>((guest) => sent.push(guest.id))
  const ydoc = new Y.Doc()
  ydoc.on('afterTransaction', (change) => apps.changed(change))
  const change = (records: 'nodes' | 'variables', value: number) => {
    let update: Uint8Array = new Uint8Array()
    ydoc.once('updateV2', (made: Uint8Array) => {
      update = made
    })
    ydoc.getMap(records).set('a', value)
    for (const guest of [OLD, NEW]) apps.send(guest, COLLAB_ACTIONS.yjsUpdate, update, 'host')
  }
  return { apps, sent, change }
}

test('steps of a variable go to an app of before together, and to one of now at once', async () => {
  const { sent, change } = board()
  for (let step = 0; step < 10; step++) change('variables', step)
  const to = (id: string) => sent.filter((guest) => guest === id).length
  expect([to('old'), to('new')]).toEqual([1, 10])
  await Bun.sleep(700)
  expect([to('old'), to('new')]).toEqual([2, 10])
})

test('only an app of before that was sent a variable may be answering one', () => {
  const { apps, change } = board()
  change('nodes', 1)
  expect([apps.mayAnswer(OLD), apps.mayAnswer(NEW)]).toEqual([false, false])
  change('variables', 1)
  expect([apps.mayAnswer(OLD), apps.mayAnswer(NEW)]).toEqual([true, false])
  apps.stop()
  expect(apps.mayAnswer(OLD)).toBe(false)
})
