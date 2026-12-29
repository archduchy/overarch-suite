import { afterEach, describe, expect, test } from 'bun:test'

import { pause } from '#collab-tests/hosting/boards'
import {
  bindCollabGraphEvents,
  createYjsGraphSync,
  registerYjsObservers,
  type CollabEditor
} from '#collab/index'
import { createPace, type Pace } from '#collab/pace'
import * as Y from 'yjs'

import { SceneGraph, type SceneGraphEventHandlers } from '@open-pencil/scene-graph'
import type { HistoryChange } from '@open-pencil/scene-graph/undo'
import { expectDefined } from '@open-pencil/test-support/assert'

const FRAME_MS = 8
const STEP_MS = 50
/** What the graph calls the events an editor passes on. */
const NODE_EVENTS = new Map<string, keyof SceneGraphEventHandlers>([
  ['node:created', 'created'],
  ['node:updated', 'updated'],
  ['node:deleted', 'deleted'],
  ['node:reparented', 'reparented'],
  ['node:reordered', 'reordered']
])

const closing: (() => void)[] = []
afterEach(() => {
  for (const close of closing.splice(0)) close()
})

/** Has a step wait a while after the one before, as those of a long drag of many layers do. */
function waitingPace(): Pace {
  let next = 0
  return {
    spend: () => (next = performance.now() + STEP_MS),
    pause: () => Math.max(0, next - performance.now())
  }
}

/** Someone's editor in a room of its own, which `connect` joins with another's. */
function openPeer(pace?: Pace) {
  const ydoc = new Y.Doc()
  const graph = new SceneGraph()
  const history = new Set<(change: HistoryChange, step?: { coalesceKey: string }) => void>()
  const editor: CollabEditor = {
    graph,
    isReadOnly: () => false,
    onEditorEvent(event, handler) {
      if (event === 'history:changed') {
        const follow = handler as (change: HistoryChange, step?: object) => void
        history.add(follow)
        return () => history.delete(follow)
      }
      const heard = NODE_EVENTS.get(event)
      return graph.onNodeEvents(heard ? { [heard]: handler } : {})
    },
    requestRender: () => undefined,
    refreshVariables: () => undefined,
    layOutPeerChanges: () => undefined,
    refreshDocumentSettings: () => undefined
  }
  const ynodes = ydoc.getMap<Y.Map<unknown>>('nodes')
  const yimages = ydoc.getMap<Uint8Array>('images')
  const quiet = { yjs: false, graph: false }
  const sync = createYjsGraphSync({
    getEditor: () => editor,
    getYdoc: () => ydoc,
    getYnodes: () => ynodes,
    getYimages: () => yimages,
    unsentOf: (id) => events.unsentOf(id),
    setSuppressYjsEvents: (value) => (quiet.yjs = value)
  })
  const events = bindCollabGraphEvents({
    editor,
    getYdoc: () => ydoc,
    getYnodes: () => ynodes,
    getSuppressGraphSync: () => quiet.graph,
    syncLocalEdit: sync.syncLocalEdit,
    pace
  })
  registerYjsObservers({
    editor,
    ydoc,
    ynodes,
    yimages,
    getSuppressYjsEvents: () => quiet.yjs,
    setSuppressGraphSync: (value) => (quiet.graph = value),
    applyYjsToGraph: sync.applyYjsToGraph
  })
  closing.push(events.unbind)
  let sent = 0
  ydoc.on('updateV2', (_update: Uint8Array, origin: unknown) => {
    if (origin !== 'remote') sent++
  })
  return {
    graph,
    ydoc,
    sync,
    events,
    sent: () => sent,
    /** The step a finished edit leaves, or joins. */
    recorded(change: HistoryChange, coalesceKey?: string) {
      for (const follow of history) follow(change, coalesceKey ? { coalesceKey } : undefined)
    },
    held: (id: string, field: string) => ynodes.get(id)?.get(field)
  }
}

function connect(from: Y.Doc, to: Y.Doc) {
  Y.applyUpdateV2(to, Y.encodeStateAsUpdateV2(from), 'remote')
  from.on('updateV2', (update: Uint8Array, origin: unknown) => {
    if (origin !== 'remote') Y.applyUpdateV2(to, update, 'remote')
  })
}

/** Two people on one board with a few layers. */
async function twoPeople(count = 1, pace?: Pace) {
  const one = openPeer(pace)
  const page = one.graph.getPages()[0].id
  const ids = Array.from(
    { length: count },
    () => one.graph.createNode('RECTANGLE', page, { name: 'Box' }).id
  )
  one.sync.syncAllNodesToYjs()
  const two = openPeer()
  connect(one.ydoc, two.ydoc)
  connect(two.ydoc, one.ydoc)
  // What follows is the first edit in a while.
  await pause(400)
  return { one, two, ids, id: ids[0], page }
}

describe('what showing a page works out', () => {
  test('is not sent, nor with a later edit of the same layer', async () => {
    const { one, two, ids } = await twoPeople(3)
    const before = one.sent()
    one.graph.applyDerivedLayoutDuring(() => {
      for (const id of ids) one.graph.updateNode(id, { width: 33, height: 44 })
    })
    await pause(50)
    expect(one.sent()).toBe(before)
    one.graph.updateNode(ids[0], { name: 'Mine' })
    await pause(50)
    expect(two.graph.getNode(ids[0])).toMatchObject({ name: 'Mine', width: 100, height: 100 })
    // A size given by hand goes as ever.
    one.graph.updateNode(ids[0], { width: 60 })
    await pause(50)
    expect(two.graph.getNode(ids[0])).toMatchObject({ width: 60, height: 100 })
  })
})

describe('what a variable gives layers while it is dragged', () => {
  /** Has the layers take a width as from a variable, as each step of a drag in a picker does. */
  async function dragVariable() {
    const people = await twoPeople(3)
    const { one, ids } = people
    const step = async (width: number) => {
      one.graph.workOutDuring(() => {
        for (const id of ids) one.graph.updateNode(id, { width })
      })
      one.recorded('record', 'drag')
      await pause(20)
    }
    for (const width of [10, 20, 30, 40]) await step(width)
    return { ...people, step }
  }
  const WAIT_MS = 1200

  test('is sent as the drag starts and once it is over', async () => {
    const { one, ids } = await dragVariable()
    expect(one.held(ids[0], 'width')).toBe(10)
    await pause(WAIT_MS)
    for (const id of ids) expect(one.held(id, 'width')).toBe(40)
  })

  test.each([
    ['one that the variable had on the way', 20],
    ['any other', 77]
  ])(
    'gives way to a value given by hand, %s, in the middle and after',
    async (_, width) => {
      const { one, two, ids, step } = await dragVariable()
      two.graph.updateNode(ids[0], { width })
      await pause(20)
      expect(one.graph.getNode(ids[0])?.width).toBe(width)
      await pause(WAIT_MS)
      two.graph.updateNode(ids[1], { width })
      await pause(WAIT_MS)
      for (const peer of [one, two]) {
        expect(ids.map((id) => peer.graph.getNode(id)?.width)).toEqual([width, width, 40])
      }
      // It can follow from the variable again with the next change of that.
      await step(50)
      await pause(WAIT_MS)
      expect(two.graph.getNode(ids[2])?.width).toBe(50)
    },
    10_000
  )
})

describe('edits that go on, as a drag does', () => {
  /** Moves the layers with every frame for a while; returns how often that was sent. */
  async function drag({ one, ids }: Awaited<ReturnType<typeof twoPeople>>, ms: number) {
    const before = one.sent()
    const start = performance.now()
    let x = 0
    while (performance.now() - start < ms) {
      x++
      for (const id of ids) one.graph.updateNode(id, { x })
      await pause(FRAME_MS)
    }
    return { x, sent: one.sent() - before }
  }

  test.each([1, 100])('are sent with every frame at first, of %d layers', async (count) => {
    const people = await twoPeople(count)
    const { x, sent } = await drag(people, 600)
    expect(x).toBeGreaterThan(10)
    expect(sent).toBeGreaterThanOrEqual(x - 1)
    await pause(20)
    expect(people.two.graph.getNode(people.id)?.x).toBe(x)
  })

  test('are sent less often once they were many, and the last always', async () => {
    const people = await twoPeople(100, createPace(100_000))
    const { x, sent } = await drag(people, 1500)
    expect(sent).toBeGreaterThan(3)
    // Each takes 40 KB and more, of which 160 bytes go in a millisecond.
    expect(sent).toBeLessThanOrEqual(12)
    await pause(600)
    for (const id of people.ids) expect(people.two.graph.getNode(id)?.x).toBe(x)
  })

  test('are sent at once when they end, are undone, or something is added', async () => {
    const { one, two, id, page } = await twoPeople(1, waitingPace())
    const at = () => two.graph.getNode(id)?.x
    one.graph.updateNode(id, { x: 1 })
    await Promise.resolve()
    expect(at()).toBe(1)
    one.graph.updateNode(id, { x: 2 })
    one.recorded('join')
    await Promise.resolve()
    expect(at()).toBe(1)
    one.recorded('record')
    await Promise.resolve()
    expect(at()).toBe(2)
    one.graph.updateNode(id, { x: 1 })
    one.recorded('undo')
    await Promise.resolve()
    expect(at()).toBe(1)
    one.graph.updateNode(id, { x: 3 })
    const added = one.graph.createNode('ELLIPSE', page, { name: 'Dot' })
    await Promise.resolve()
    expect(at()).toBe(3)
    expect(two.graph.getNode(added.id)?.name).toBe('Dot')
  })

  test('are sent when the room is left or the page goes in the middle', async () => {
    const { one, two, id } = await twoPeople(1, waitingPace())
    one.graph.updateNode(id, { x: 1 })
    await Promise.resolve()
    one.graph.updateNode(id, { x: 2 })
    one.events.flush()
    expect(two.graph.getNode(id)?.x).toBe(2)
    one.graph.updateNode(id, { x: 3 })
    one.events.unbind()
    expect(two.graph.getNode(id)?.x).toBe(3)
  })

  test('keep what others change meanwhile, and are not put back by it', async () => {
    const { one, two, id } = await twoPeople(1, waitingPace())
    one.graph.updateNode(id, { x: 1 })
    await Promise.resolve()
    one.graph.updateNode(id, { x: 2, y: 2 })
    two.graph.updateNode(id, { name: 'Theirs', y: 9 })
    await Promise.resolve()
    expect(one.graph.getNode(id)).toMatchObject({ x: 2, y: 2, name: 'Theirs' })
    await pause(80)
    for (const { graph } of [one, two])
      expect(graph.getNode(id)).toMatchObject({ x: 2, y: 2, name: 'Theirs' })
  })

  test('are taken back whole where they may no longer be sent', async () => {
    const { one, two, ids, id, page } = await twoPeople(4, waitingPace())
    const [, removed, moved, last] = ids
    const inside = one.graph.createNode('RECTANGLE', page, { name: 'Holds others' })
    await Promise.resolve()
    expect(one.events.drop()).toBeNull()
    const held = () => ids.map((each) => one.graph.getNode(each)?.name)
    const before = { names: held(), order: [...expectDefined(one.graph.getNode(page)).childIds] }
    const sent = one.sent()

    one.graph.updateNode(id, { x: 40, name: 'Unsent' })
    one.graph.deleteNode(removed)
    one.graph.reparentNode(moved, inside.id)
    one.graph.insertChildAt(last, page, 0)
    const added = one.graph.createNode('RECTANGLE', page, { name: 'New' })
    one.sync.takeBackEdit(expectDefined(one.events.drop()))
    // What puts the layers back is an edit here only as nothing tells this room otherwise.
    one.events.drop()
    await pause(80)

    expect(one.sent()).toBe(sent)
    expect(one.graph.getNode(added.id)).toBeUndefined()
    expect(one.graph.getNode(id)).toMatchObject({ x: 0, name: 'Box' })
    expect(one.graph.getNode(moved)?.parentId).toBe(page)
    expect({ names: held(), order: one.graph.getNode(page)?.childIds }).toEqual(before)
    expect(two.graph.getNode(page)?.childIds).toEqual(before.order)
    // The room's next change finds everything where it was.
    two.graph.updateNode(moved, { name: 'Theirs' })
    await Promise.resolve()
    expect(one.graph.getNode(moved)).toMatchObject({ name: 'Theirs', parentId: page })
  })

  test.each([
    ['', true],
    [', of which it is the first', false]
  ])('keep what others override in the same instance meanwhile%s', async (_, hasSome) => {
    const { one, two, id } = await twoPeople(1, waitingPace())
    const layersOf = (peer: typeof one) => peer.graph.getNode(id)?.instanceOverrides.layers
    const override = (peer: typeof one, texts: Record<string, string>) => {
      const layers = new Map(layersOf(peer))
      for (const [layer, text] of Object.entries(texts))
        layers.set(layer, new Map([['text', text]]))
      peer.graph.updateNode(id, { instanceOverrides: { self: new Map(), layers } })
    }
    if (hasSome) override(one, { a: '1' })
    else one.graph.updateNode(id, { x: 1 })
    await Promise.resolve()
    override(one, { a: 'ours' })
    override(two, { a: 'theirs', b: 'theirs' })
    await Promise.resolve()
    expect(layersOf(one)?.get('a')?.get('text')).toBe('ours')
    await pause(80)
    for (const peer of [one, two]) {
      expect(layersOf(peer)?.get('a')?.get('text')).toBe('ours')
      expect(layersOf(peer)?.get('b')?.get('text')).toBe('theirs')
    }
  })
})
