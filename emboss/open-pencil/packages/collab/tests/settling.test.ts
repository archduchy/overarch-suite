import { afterEach, expect, test } from 'bun:test'

import { pause } from '#collab-tests/hosting/boards'
import type { EditScope } from '#collab/graph-events'
import { createSettler } from '#collab/settling'

import { SceneGraph } from '@open-pencil/scene-graph'

/** Longer than a settler waits once nothing new comes. */
const QUIET_MS = 1300
const SAM = new Set(['sam'])

const settlers: { stop: () => void }[] = []
afterEach(() => {
  for (const settler of settlers.splice(0)) settler.stop()
})

/** A layer whose width and height this app shows otherwise than the room, for as long as set. */
function start({ mayWrite = true }: { mayWrite?: boolean } = {}) {
  const graph = new SceneGraph()
  const { id } = graph.createNode('RECTANGLE', graph.getPages()[0].id)
  const room: Record<string, unknown> = { width: 1, height: 2 }
  const here: Record<string, unknown> = { width: 10, height: 2 }
  const written: EditScope[] = []
  const paid: number[] = []
  const state = { isPaused: false, mayWrite }
  const settler = createSettler({
    getGraph: () => graph,
    purse: { mayWrite: () => state.mayWrite, payAgain: (bytes) => paid.push(bytes) },
    compare: (_id, field) => ({ now: here[field], held: room[field] }),
    followedIn: () => new Set(['width', 'height']),
    write: (_edit, scope) => {
      written.push(scope)
      room.width = here.width
    },
    isPaused: () => state.isPaused
  })
  settlers.push(settler)
  return { id, settler, state, room, here, written, paid }
}

test('what still differs from the room after a while is written, for whoever is behind it', async () => {
  const { id, settler, written } = start()
  settler.note(id, ['width', 'height'], SAM)
  expect(written).toEqual([])
  await pause(QUIET_MS)
  expect(written).toEqual([{ cause: SAM, only: new Map([[id, new Set(['width'])]]) }])
})

test('nothing is written that the guest’s own app sent by then', async () => {
  const { id, settler, room, written } = start()
  settler.note(id, ['width', 'height'], SAM)
  room.width = 10
  await pause(QUIET_MS)
  expect(written).toEqual([])
})

test('nothing is written that there is no room for', async () => {
  const { id, settler, written } = start({ mayWrite: false })
  settler.note(id, ['width'], SAM)
  await pause(QUIET_MS)
  expect(written).toEqual([])
})

test('it waits until this app may write', async () => {
  const { id, settler, state, written } = start()
  state.isPaused = true
  settler.note(id, ['width'], SAM)
  await pause(QUIET_MS)
  expect(written).toEqual([])
  state.isPaused = false
  await pause(QUIET_MS)
  expect(written).toHaveLength(1)
})

test('a large value put in place of another counts for whoever is behind it', async () => {
  const { id, settler, room, here, paid } = start()
  settler.note(id, ['width'], SAM)
  await pause(QUIET_MS)
  expect(paid).toEqual([])
  room.width = 'a'.repeat(5000)
  here.width = 'b'.repeat(5000)
  settler.note(id, ['width'], SAM)
  await pause(QUIET_MS)
  expect(paid).toHaveLength(1)
  expect(paid[0]).toBeGreaterThan(4000)
})
