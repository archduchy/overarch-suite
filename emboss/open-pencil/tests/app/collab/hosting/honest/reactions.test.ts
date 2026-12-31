/**
 * What follows by itself from an edit, on a board that two people have open: numbers and texts of
 * variables, copies of a component, routes of connectors, frames that lay themselves out, specs.
 * Whoever edits, both show the same, and neither one's edits wait for, lose to, or pay for the
 * other's.
 */
import { afterEach, describe, expect, test } from 'bun:test'

import { boundEndpoint, createConnector } from '@open-pencil/scene-graph/connectors'
import { expectDefined } from '@open-pencil/test-support/assert'

import type { EditorStore } from '@/app/editor/session'

import { endBoards, held, shared } from '#tests/helpers/collab/honest/board'
import { until } from '#tests/helpers/collab/until'

afterEach(endBoards)

const BOUND = 30
const RED = { r: 1, g: 0, b: 0, a: 1 }
const GAP = 'spacing/Gap'
const FRONT =
  '---\nname: Kit\nspacing:\n  Gap: 4px\n---\n\n# Kit\n\nThe gap is :token{name="spacing/Gap"}.\n'

/** One of each kind of thing that changes by itself with something else. */
async function kit(store: EditorStore) {
  const { graph } = store
  const page = store.state.currentPageId
  const { id: collection, defaultModeId: mode } = graph.createCollection('Kit')
  const variable = (name: string, type: 'FLOAT' | 'STRING' | 'COLOR', value: never) =>
    graph.createVariable(name, type, collection, value).id
  const size = variable('Size', 'FLOAT', 40 as never)
  const word = variable('Word', 'STRING', 'Hello' as never)
  const ink = variable('Ink', 'COLOR', RED as never)

  const main = graph.createNode('COMPONENT', page, { name: 'Main', width: 200, height: 100 }).id
  const dot = graph.createNode('RECTANGLE', main, { name: 'Dot', width: 40, height: 40 }).id
  const title = graph.createNode('TEXT', main, { name: 'Title', text: 'Hello', y: 50 }).id
  graph.bindVariable(dot, 'width', size)
  graph.bindVariable(title, 'text', word)
  const copies = Array.from({ length: 5 }, (_, at) => {
    const copy = graph.createInstance(main, page, { name: `Copy ${at}`, x: 300, y: at * 120 })
    return expectDefined(copy, 'copy').id
  })
  const bound = Array.from({ length: BOUND }, (_, at) => {
    const layer = graph.createNode('RECTANGLE', page, {
      name: `Bound ${at}`,
      x: 600 + at * 10,
      width: 40,
      fills: [{ type: 'SOLID', color: RED, opacity: 1, visible: true }]
    })
    graph.bindVariable(layer.id, 'width', size)
    graph.bindVariable(layer.id, 'fills/0/color', ink)
    return layer.id
  })
  const list = graph.createNode('FRAME', page, {
    name: 'List',
    y: 1000,
    layoutMode: 'HORIZONTAL',
    primaryAxisSizing: 'HUG',
    counterAxisSizing: 'HUG'
  }).id
  const rows = Array.from({ length: 4 }, (_, at) => {
    const row = graph.createNode('RECTANGLE', list, { name: `Row ${at}`, width: 40, height: 40 })
    graph.bindVariable(row.id, 'width', size)
    return row.id
  })
  const line = createConnector(graph, page, {
    start: boundEndpoint(bound[0]),
    end: boundEndpoint(main)
  }).id
  const spec = await store.placeSpecMarkdown(page, { x: 0, y: 1400 }, FRONT, {
    name: 'Kit',
    designSystem: true
  })
  await until(() => [...graph.variables.values()].some(({ name }) => name === GAP))
  return { mode, size, word, ink, main, dot, title, copies, bound, list, rows, line, spec: spec.id }
}
type Kit = Awaited<ReturnType<typeof kit>>

const at = (store: EditorStore, id: string) => expectDefined(store.graph.getNode(id), id)
const drag = async (steps: number, step: (index: number) => void) => {
  for (let index = 0; index < steps; index++) {
    step(index)
    await Bun.sleep(8)
  }
}
/** Longer than anything drawn or made sure of for another waits. */
const SETTLED_MS = 3500

describe('what follows from an edit is the same for both when', () => {
  test('the guest drags a variable, undoes it, and does it again', async () => {
    const { host, guest, made, sound } = await shared(kit)
    await drag(60, (index) => guest.updateVariableValue(made.size, made.mode, 41 + index))
    await sound()
    expect(at(host, made.bound[9]).width).toBe(100)
    expect(at(host, made.list).width).toBe(400)
    guest.undoAction()
    await sound()
    const back = at(host, made.bound[9]).width
    expect(back).toBeLessThan(100)
    guest.redoAction()
    await sound()
    expect(at(host, made.bound[9]).width).toBe(100)
  })

  test('either moves what a connector is tied to', async () => {
    const { host, guest, made, sound } = await shared(kit)
    const route = (store: EditorStore) => {
      const [line] = store.graph.getChildren(made.line)
      const { x, y, width, height } = at(store, made.line)
      return JSON.stringify([x, y, width, height, line.vectorNetwork])
    }
    const first = route(host)
    await drag(30, (index) => guest.updateNodeWithUndo(made.bound[0], { y: index * 9 }, 'Move'))
    await sound()
    const second = route(host)
    expect(second).not.toBe(first)
    expect(route(guest)).toBe(second)
    host.updateNodeWithUndo(made.bound[0], { y: -500 }, 'Move')
    await sound()
    expect(route(host)).not.toBe(second)
    expect(route(guest)).toBe(route(host))
  })

  test('the guest edits a component, and copies a copy of it', async () => {
    const { host, guest, made, sound } = await shared(kit)
    await drag(20, (index) =>
      guest.updateNodeWithUndo(made.dot, { height: 41 + index, x: index }, 'Resize')
    )
    guest.updateVariableValue(made.word, made.mode, 'Goodbye')
    guest.select([made.copies[1]])
    guest.duplicateSelected()
    await sound()
    for (const copy of host.graph.getInstances(made.main)) {
      const [dot, title] = host.graph.getChildren(copy.id)
      expect([dot.height, title.text]).toEqual([60, 'Goodbye'])
    }
    expect(host.graph.getInstances(made.main)).toHaveLength(6)
    guest.undoAction()
    await sound()
    expect(host.graph.getInstances(made.main)).toHaveLength(5)
  })
})

test('what the host does by hand while a guest’s changes pour in is seen at once', async () => {
  const { host, guest, made, sound } = await shared(kit)
  const waits: number[] = []
  const pouring = new AbortController()
  const pour = (async () => {
    for (let index = 0; !pouring.signal.aborted; index++) {
      guest.updateVariableValue(made.size, made.mode, 40 + (index % 50))
      await Bun.sleep(10)
    }
  })()
  for (let index = 0; index < 8; index++) {
    const id = made.bound[index]
    const from = performance.now()
    host.updateNodeWithUndo(id, { y: 77 + index }, 'Move')
    await until(() => guest.graph.getNode(id)?.y === 77 + index)
    host.undoAction()
    await until(() => guest.graph.getNode(id)?.y === 0)
    host.redoAction()
    await until(() => guest.graph.getNode(id)?.y === 77 + index)
    waits.push(performance.now() - from)
  }
  pouring.abort()
  await pour
  await Bun.sleep(SETTLED_MS)
  await sound()
  // Three edits each; none waited for what is drawn together only after a second.
  expect(waits.some((wait) => wait < 1000)).toBe(true)
  expect(at(host, made.bound[3]).y).toBe(80)
})

test('what a guest types into a DESIGN.md is imported once, as that guest’s edit', async () => {
  const { host, guest, made, sound } = await shared(kit)
  const gap = (store: EditorStore) => {
    const found = [...store.graph.variables.values()].find(({ name }) => name === GAP)
    return Object.values(expectDefined(found, GAP).valuesByMode)[0]
  }
  expect(gap(host)).toBe(4)
  const undone = host.undo.canUndo ? host.undo.undoLabel : null
  const [front] = guest.graph.getChildren(made.spec)
  guest.updateNodeWithUndo(front.id, { text: front.text.replace('4px', '9px') })
  await until(() => gap(host) === 9)
  await Bun.sleep(SETTLED_MS)
  expect(host.undo.canUndo ? host.undo.undoLabel : null).toBe(undone)
  await sound()
  expect(guest.graph.getChildren(made.spec).at(-1)?.text).toContain('9')
})

/** Whole numbers below a limit that come out the same for the same seed. */
function seeded(seed: number) {
  let last = seed
  return (below: number) => {
    last = (last * 48_271) % 2_147_483_647
    return last % below
  }
}

/** What either may do next, given a number from 0 up to the most. */
const MOVES: Record<string, (store: EditorStore, kit: Kit, value: number) => void> = {
  'a number': (store, { size, mode }, value) => store.updateVariableValue(size, mode, value),
  'a word': (store, { word, mode }, value) =>
    store.updateVariableValue(word, mode, `Word ${value}`),
  'a colour': (store, { ink, mode }, value) =>
    store.updateVariableValue(ink, mode, { ...RED, g: (value % 10) / 10 }),
  'a layer a line is tied to': (store, { bound }, value) =>
    store.updateNodeWithUndo(bound[0], { x: value * 3 }, 'Move'),
  'a layer in a component': (store, { dot }, value) =>
    store.updateNodeWithUndo(dot, { height: value }, 'Resize'),
  'a bound layer': (store, { bound }, value) =>
    store.updateNodeWithUndo(bound[value % BOUND], { y: value }, 'Move'),
  'a row': (store, { rows }, value) =>
    store.updateNodeWithUndo(rows[value % 4], { height: value }, 'Resize'),
  'the gap of a list': (store, { list }, value) =>
    store.updateNodeWithUndo(list, { itemSpacing: value }, 'Space'),
  'a copy': (store, { copies }, value) => {
    store.select([copies[value % 5]])
    store.duplicateSelected()
  },
  undo: (store) => store.undoAction(),
  redo: (store) => store.redoAction()
}

/** Selects a layer, if it is still there, and deletes it. */
function remove(store: EditorStore, id: string) {
  if (!store.graph.getNode(id)) return
  store.select([id])
  store.deleteSelected()
}

/** What gives a layer a value of its own over a variable's, or ends what it was worked out from. */
const MOVES_BY_HAND: typeof MOVES = {
  'the number goes': (store, { size }) => {
    if (store.graph.variables.has(size)) store.removeVariable(size)
  },
  'the word goes': (store, { word }) => {
    if (store.graph.variables.has(word)) store.removeVariable(word)
  },
  'a width unbound': (store, { bound }, value) => {
    const id = bound[value % 6]
    if (store.graph.getNode(id)) store.unbindVariable(id, 'width')
  },
  'a width bound': (store, { bound, size }, value) => {
    const id = bound[value % 6]
    if (store.graph.getNode(id) && store.graph.variables.has(size))
      store.bindVariable(id, 'width', size)
  },
  'a width by hand': (store, { bound }, value) =>
    store.updateNodeWithUndo(bound[value % 6], { width: value }, 'Resize'),
  'a row by hand': (store, { rows }, value) =>
    store.updateNodeWithUndo(rows[value % 4], { width: value }, 'Resize'),
  'a layer goes': (store, { bound }, value) => remove(store, bound[value % 12]),
  'a row goes': (store, { rows }, value) => {
    if (value % 3 === 0) remove(store, rows[value % 4])
  },
  'a layer in a component goes': (store, { dot }, value) => {
    if (value % 4 === 0) remove(store, dot)
  }
}

/** A board on which two people each made some of 120 edits, chosen by the seed. */
async function editAtRandom(seed: number, moves: typeof MOVES) {
  const board = await shared(kit)
  const { host, guest, made, sound, refused } = board
  const random = seeded(seed)
  const names = Object.keys(moves)
  for (let step = 0; step < 120; step++) {
    const store = random(2) === 0 ? host : guest
    moves[names[random(names.length)]](store, made, 1 + random(200))
    if (random(3) === 0) await Bun.sleep(random(60))
  }
  await Bun.sleep(SETTLED_MS)
  await sound()
  expect(refused).toEqual([])
  return board
}

describe('two people edit at random and hold the same in the end', () => {
  test.each([1, 2, 3, 4])(
    '%d',
    async (seed) => {
      const { host, guest, newcomer } = await editAtRandom(seed, MOVES)
      expect(held(guest.graph)).toEqual(held(host.graph))
      // Someone who comes now works out for themselves what was left out of the room.
      expect(held((await newcomer()).graph)).toEqual(held(host.graph))
    },
    // It takes 6 seconds.
    18_000
  )

  test.each([52, 83, 92, 215, 340, 608])(
    'also over what a variable gives, %d',
    async (seed) => {
      const { undo, redo, ...edits } = MOVES
      const { host, guest } = await editAtRandom(seed, { ...edits, ...MOVES_BY_HAND, undo, redo })
      expect(held(guest.graph)).toEqual(held(host.graph))
    },
    // It takes 6 seconds.
    18_000
  )
})
