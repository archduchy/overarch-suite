import { afterEach, expect, spyOn, test } from 'bun:test'

import { createBoards, settle, until, type Boards } from '#collab-tests/hosting/boards'
import { intruders, NOTHING } from '#collab-tests/hosting/hostile'
import { COLLAB_ACTIONS, encodeSyncReplyFromUpdate } from '#collab/room/protocol'
import * as Y from 'yjs'

let boards: Boards = createBoards()
const undo: (() => void)[] = []
afterEach(async () => {
  for (const step of undo.splice(0)) step()
  await boards.close()
})
const { insider } = intruders(() => boards, undo)

test.each([
  ['edit', 'removals', 4],
  ['edit', 'copies', 4],
  ['view', 'removals', 2],
  ['view', 'copies', 2]
] as const)(
  'who may %s has the host read %s it knows only as far as its time goes',
  async (defaultRole, what, most) => {
    boards = createBoards()
    const { host: start, join } = boards
    const ann = await start({ door: false, defaultRole })
    const sam = await join(ann, 'Sam')
    const mallory = await insider(ann)
    // Everything takes half a second to read by this clock, while no time passes on the other.
    let time = performance.now()
    const clock = spyOn(performance, 'now').mockImplementation(() => (time += 500))
    const read = spyOn(Y, 'decodeUpdateV2')
    try {
      const known = Y.encodeStateAsUpdateV2(mallory.doc, Y.encodeStateVector(mallory.doc))
      for (let index = 0; index < 40; index++) {
        if (what === 'removals') mallory.send(COLLAB_ACTIONS.yjsUpdate, known)
        else mallory.send(COLLAB_ACTIONS.syncReply, encodeSyncReplyFromUpdate(known, NOTHING))
      }
      await settle()
      const judged = read.mock.calls.filter(([update]) => update.length === known.length)
      expect(judged.length).toBeGreaterThan(0)
      expect(judged.length).toBeLessThanOrEqual(most)
      // It is slowed, not put off, and the others notice nothing.
      expect(ann.events.some(({ kind }) => kind === 'dropped')).toBe(false)
      ann.draw('Still here')
      await until(() => sam.has('Still here'), 'the others unharmed')
    } finally {
      clock.mockRestore()
      read.mockRestore()
    }
  }
)

test('a host that never stops sending does not keep a guest from leaving', async () => {
  boards = createBoards()
  const { host: start, join } = boards
  const ann = await start({ door: false })
  const sam = await join(ann, 'Sam')
  let time = performance.now()
  const clock = spyOn(performance, 'now').mockImplementation(() => (time += 500))
  try {
    const applied = { count: 0 }
    sam.room().ydoc.on('updateV2', () => applied.count++)
    for (let index = 0; index < 200; index++) ann.room().ydoc.getMap('meta').set('name', `${index}`)
    await settle()
    expect(applied.count).toBeGreaterThan(0)
    expect(applied.count).toBeLessThan(50)
    sam.guest.leave()
    expect(sam.phases.at(-1)).toBe('left')
  } finally {
    clock.mockRestore()
  }
})
