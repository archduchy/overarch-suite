import { afterEach, expect, test } from 'bun:test'

import {
  createBoards,
  layer,
  settle,
  TEST_FILE,
  until,
  type Boards,
  type Seated
} from '#collab-tests/hosting/boards'
import { fields, guestOf } from '#collab-tests/hosting/edits'
import { createGuestEditLimits } from '#collab/hosting/index'

import type { SceneNode } from '@open-pencil/scene-graph'
import {
  MAX_ACTION_DEPTH,
  type PrototypeAction,
  type PrototypeInteraction
} from '@open-pencil/scene-graph/prototype'

let boards: Boards | null = null
afterEach(async () => {
  await boards?.close()
  boards = null
})

const click = (id: string, ...actions: PrototypeAction[]): PrototypeInteraction => ({
  id,
  trigger: { type: 'ON_CLICK' },
  actions
})
/** Interactions of shapes no guest may write, as a document from another version may hold them. */
function odd(): PrototypeInteraction[] {
  let deep: PrototypeAction = { type: 'BACK' }
  for (let depth = 0; depth < MAX_ACTION_DEPTH + 3; depth++)
    deep = { type: 'CONDITIONAL', blocks: [{ condition: true, actions: [deep] }] }
  const unknown = { type: 'ON_GAZE', ms: 5 } as never
  const later = { type: 'LATER', with: [1] } as never
  return [
    click('deep', { type: 'CLOSE' }, deep),
    { id: 'trigger', trigger: unknown, actions: [{ type: 'BACK' }, { type: 'CLOSE' }] },
    click('action', { type: 'BACK' }, later)
  ]
}

/** Ann hosts a layer with `odd()` and an ordinary interaction, and Sam is her guest. */
async function seats(extra: Partial<SceneNode> = {}) {
  boards = createBoards()
  const ann = await boards.host()
  ann.draw('Old', { interactions: [...odd(), click('own', { type: 'BACK' })], ...extra })
  const limits = createGuestEditLimits({
    author: () => 'Sam',
    file: TEST_FILE,
    onHeldBack: () => undefined
  })
  const sam = await boards.join(ann, 'Sam', {}, limits)
  await until(() => sam.has('Old'), 'the layer')
  const old = (seat: Seated) => {
    const found = layer(seat.editor, 'Old')
    if (!found) throw new Error('No layer')
    return found
  }
  let marks = 0
  /** Sam's edit, once Ann has it, with nothing refused and nothing loaded anew. */
  async function edit(change: Partial<SceneNode>) {
    sam.editor.graph.updateNode(old(sam).id, change)
    const mark = `Mark ${++marks}`
    await Promise.resolve()
    sam.draw(mark)
    await until(() => ann.has(mark), 'the edit')
    await settle()
    expect(ann.events.filter(({ kind }) => kind === 'edit-refused')).toEqual([])
    expect(sam.reloads).toEqual([])
    expect(old(sam).interactions).toEqual(old(ann).interactions)
    return old(ann)
  }
  return { ann, sam, old, edit }
}

test('a guest’s other edits of a layer leave its older interactions alone', async () => {
  const { edit } = await seats()
  expect(await edit({ opacity: 0.5 })).toMatchObject({
    opacity: 0.5,
    interactions: [...odd(), click('own', { type: 'BACK' })]
  })
  const changed = click('own', { type: 'CLOSE' })
  expect((await edit({ interactions: [...odd(), changed] })).interactions).toEqual([
    ...odd(),
    changed
  ])
  // Even an edit that something is taken out of.
  const url: PrototypeAction = { type: 'URL', url: 'https://new.example/' }
  expect(
    (await edit({ interactions: [click('own', url, { type: 'BACK' }), ...odd()] })).interactions
  ).toEqual([click('own', { type: 'NONE' }, { type: 'BACK' }), ...odd()])
  expect((await edit({ interactions: odd().slice(1) })).interactions).toEqual(odd().slice(1))
})

test('a change to an older interaction that may not be written is given up, not what was there', async () => {
  const { edit } = await seats()
  const changed = odd().map((interaction) => ({
    ...interaction,
    actions: [...interaction.actions, { type: 'CLOSE' as const }]
  }))
  expect((await edit({ interactions: changed })).interactions).toEqual(odd())
})

test('an instance keeps an older interaction it overrides', async () => {
  const state = (opacity: number, interactions = odd()): SceneNode['instanceOverrides'] => ({
    self: new Map<never, unknown>([
      ['interactions' as never, interactions],
      ['opacity' as never, opacity]
    ]),
    layers: new Map([['inner', new Map([['interactions' as never, interactions as unknown]])]])
  })
  const { edit } = await seats({ instanceOverrides: state(1) })
  expect((await edit({ x: 9 })).instanceOverrides).toEqual(state(1))
  expect((await edit({ instanceOverrides: state(0.5) })).instanceOverrides).toEqual(state(0.5))
  const more = [...odd(), click('new', { type: 'BACK' })]
  expect((await edit({ instanceOverrides: state(0.5, more) })).instanceOverrides).toEqual(
    state(0.5, more)
  )
})

test('the host takes an older interaction as it is, and no other of its shape', async () => {
  const { ann, old } = await seats()
  const judge = (interactions: unknown) => {
    const sam = guestOf(ann.room().ydoc)
    return sam.judge(
      sam.edit((doc) => fields(doc, 'nodes', old(ann).id).set('interactions', interactions))
    ).kind
  }
  expect(judge([click('own', { type: 'CLOSE' }), ...odd()])).toBe('taken')
  for (const [at, interaction] of odd().entries()) {
    const other = { ...interaction, actions: [...interaction.actions, { type: 'BACK' }] }
    expect(judge(odd().with(at, other as PrototypeInteraction))).toBe('refused')
  }
})
