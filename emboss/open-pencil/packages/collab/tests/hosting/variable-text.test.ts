import { describe, expect, test } from 'bun:test'

import { mapOf, nested, part } from '#collab-tests/hosting/edits'
import {
  addLayer,
  documentOf,
  removeLayer,
  setField,
  type LayerSpec
} from '#collab-tests/hosting/layers'
import { boardOf, KB } from '#collab-tests/hosting/sizes'
import { transactFor } from '#collab/cause'
import { weigh } from '#collab/hosting/gate/shown/weight'
import { SIZE_LIMITS } from '#collab/hosting/size/budget'
import type * as Y from 'yjs'

import { OWN_EDIT, type WriteCause } from '@open-pencil/scene-graph'

const LAYERS = 40
const LONG = 'x'.repeat(100_000)
/** What the host writes at the least once a long value reaches every bound layer: name and text. */
const WRITTEN = LAYERS * 2 * weigh(LONG)

type Values = Record<string, unknown>
const bound = (variable: string) => ({ boundVariables: { text: variable } })

function setVariable(doc: Y.Doc, id: string, values: Values | Y.Map<unknown>, type = 'STRING') {
  const record = mapOf({ id, name: id, type, collectionId: 'c' })
  record.set('valuesByMode', values)
  part(doc, 'variables').set(id, record)
}
const giveValue = (doc: Y.Doc, id: string, value: unknown, mode = 'm1') =>
  nested(part(doc, 'variables').get(id) as Y.Map<unknown>, 'valuesByMode').set(mode, value)

/** A formula that joins a variable to itself, twice as often with each step. */
const joined = (steps: number): unknown =>
  steps === 0
    ? { aliasId: 'other' }
    : { operator: 'add', operands: [joined(steps - 1), joined(steps - 1)] }

/** A board of the host with texts bound to a short variable, or to none. */
function start(binding: object = bound('v'), layers: Record<string, LayerSpec> = {}) {
  const ydoc = documentOf({
    ...Object.fromEntries(
      Array.from({ length: LAYERS }, (_, index): [string, LayerSpec] => [
        `t${index}`,
        ['TEXT', 'page', { text: 'a', ...binding }]
      ])
    ),
    ...layers
  })
  ydoc.transact(() => {
    setVariable(ydoc, 'v', mapOf({ m1: 'a', m2: 'b' }))
    setVariable(ydoc, 'other', mapOf({ m1: 'a' }))
  })
  const board = boardOf(ydoc, SIZE_LIMITS)
  const sam = board.guest('sam')
  return { ...board, sam, made: () => board.tally.of('sam') - board.recount().of('sam') }
}
type Board = ReturnType<typeof start>
const bindAll = (doc: Y.Doc, id: string) => {
  for (let index = 0; index < LAYERS; index++)
    setField(doc, `t${index}`, 'boundVariables', { text: id })
}
/** What the app of the host does by itself: writes the value into every layer bound to it. */
function hostWrites({ ydoc, budget }: Board, text: string) {
  ydoc.transact(() => {
    for (let index = 0; index < LAYERS; index++) {
      setField(ydoc, `t${index}`, 'text', text)
      setField(ydoc, `t${index}`, 'name', text)
    }
  })
  budget.settle()
}

describe('a text the host writes into every layer bound to a variable counts for its guest', () => {
  const WAYS: Record<string, { edits: ((doc: Y.Doc) => void)[]; board?: () => Board }> = {
    'a value of a variable layers are bound to': {
      edits: [(doc) => giveValue(doc, 'v', LONG)]
    },
    'a value of a mode that is not shown now': {
      edits: [(doc) => giveValue(doc, 'v', LONG, 'm2')]
    },
    'a variable put anew, with its values as one plain object': {
      edits: [(doc) => setVariable(doc, 'v', { m1: LONG })]
    },
    'a variable of another type than text': {
      edits: [
        (doc) => setVariable(doc, 'v', mapOf({ m1: { aliasId: 'other' } }), 'COLOR'),
        (doc) => giveValue(doc, 'other', LONG)
      ]
    },
    'the binding after the value': {
      board: () => start({}),
      edits: [(doc) => giveValue(doc, 'v', LONG), (doc) => bindAll(doc, 'v')]
    },
    'the binding before the variable': {
      board: () => start(bound('late')),
      edits: [(doc) => setVariable(doc, 'late', mapOf({ m1: LONG }))]
    },
    'a variable that stands for another': {
      edits: [
        (doc) => giveValue(doc, 'other', LONG),
        (doc) => giveValue(doc, 'v', { aliasId: 'other' })
      ]
    },
    'the variable another stands for': {
      edits: [
        (doc) => giveValue(doc, 'v', { aliasId: 'other' }),
        (doc) => giveValue(doc, 'other', LONG)
      ]
    },
    'a formula that joins a text to itself': {
      edits: [
        (doc) => {
          giveValue(doc, 'other', LONG.slice(0, LONG.length / 8))
          giveValue(doc, 'v', { expression: 'FORMULA', type: 'STRING', value: joined(3) })
        }
      ]
    },
    'variables that go round in circles': {
      edits: [
        (doc) => {
          giveValue(doc, 'other', { aliasId: 'v' })
          giveValue(doc, 'v', { aliasId: 'other' })
          giveValue(doc, 'other', LONG, 'm2')
        }
      ]
    }
  }

  test.each(Object.entries(WAYS))('%s', (_name, { edits, board = start }) => {
    const { sam, made } = board()
    for (const edit of edits) expect(sam.send(edit)).toBeNull()
    expect(made()).toBeGreaterThanOrEqual(WRITTEN)
    expect(made()).toBeLessThan(WRITTEN * 1.3)
  })

  test('in every instance that shows a bound layer, also one of its own', () => {
    const instances = Object.fromEntries(
      Array.from({ length: 30 }, (_, index): [string, LayerSpec] => [
        `i${index}`,
        ['INSTANCE', 'page', { componentId: 'main' }]
      ])
    )
    const inside = start(
      {},
      {
        main: ['COMPONENT', 'page'],
        leaf: ['TEXT', 'main', { text: 'a', ...bound('v') }],
        ...instances
      }
    )
    expect(inside.sam.send((doc) => giveValue(doc, 'v', LONG))).toBeNull()
    expect(inside.made()).toBeGreaterThanOrEqual(30 * 2 * weigh(LONG))

    const own = start(
      {},
      {
        main: ['COMPONENT', 'page'],
        leaf: ['TEXT', 'main', { text: 'a' }],
        ...instances
      }
    )
    expect(own.sam.send((doc) => giveValue(doc, 'v', LONG))).toBeNull()
    const before = own.made()
    const bind = own.sam.send((doc) => {
      for (let index = 0; index < 30; index++)
        setField(
          doc,
          `i${index}`,
          'instanceOverrides',
          mapOf({ 'leaf\u001fboundVariables/text': { defined: true, value: 'v' } })
        )
    })
    expect(bind).toBeNull()
    expect(own.made() - before).toBeGreaterThanOrEqual(30 * 2 * weigh(LONG))
  })
})

describe('a value for many layers', () => {
  test('is refused before the host writes it where it comes to too much', () => {
    const { sam, made } = start()
    const huge = 'x'.repeat(Math.ceil(SIZE_LIMITS.guest / 4 / LAYERS))
    expect(sam.send((doc) => giveValue(doc, 'v', huge))).toBe('instances')
    expect(made()).toBeLessThan(64 * KB)
    // The same text where nothing is bound to it takes the room of one.
    expect(sam.send((doc) => giveValue(doc, 'other', huge))).toBeNull()
    expect(sam.send((doc) => bindAll(doc, 'other'))).toBe('instances')
  })

  test('stays with the guest once the host has written it, and no more than that', () => {
    const board = start()
    expect(board.sam.send((doc) => giveValue(doc, 'v', LONG))).toBeNull()
    const once = board.made()
    hostWrites(board, LONG)
    expect(board.made()).toBeGreaterThanOrEqual(WRITTEN)
    // Up and down again, as a slider or a mode that is switched does it.
    for (let turn = 0; turn < 10; turn++) {
      const value = turn % 2 ? LONG : 'short'
      expect(board.sam.send((doc) => giveValue(doc, 'v', value))).toBeNull()
      hostWrites(board, value)
    }
    expect(board.made()).toBeLessThanOrEqual(once * 1.1)
  })

  test('is given back with a shorter value, the layers, or the binding once they are short', () => {
    for (const undo of [
      (doc: Y.Doc) => giveValue(doc, 'v', 'a'),
      (doc: Y.Doc) => {
        for (let index = 0; index < LAYERS; index++) removeLayer(doc, `t${index}`)
      },
      (doc: Y.Doc) => bindAll(doc, 'other')
    ]) {
      const board = start()
      expect(board.sam.send((doc) => giveValue(doc, 'v', LONG))).toBeNull()
      expect(board.sam.send(undo)).toBeNull()
      expect(board.made()).toBeLessThan(64 * KB)
    }
  })

  test('counts for the host where the host gives it', () => {
    const board = start()
    board.ydoc.transact(() => giveValue(board.ydoc, 'v', LONG))
    hostWrites(board, LONG)
    expect(board.made()).toBe(0)
    expect(board.sam.send((doc) => addLayer(doc, 'n', ['TEXT', 'page', { text: 'a' }]))).toBeNull()
    expect(board.made()).toBeLessThan(64 * KB)
  })
})

describe('what a guest puts where the app of the host writes by itself stays with the guest', () => {
  const JUNK = 'junk '.repeat(20_000)
  /** A layer the host draws, and how a guest fills it before `cause` has something else there. */
  function overwritten(
    layers: Record<string, LayerSpec>,
    drawn: string,
    cause: WriteCause,
    text = 'as the host has it'
  ) {
    const board = start({}, layers)
    expect(board.sam.send((doc) => setField(doc, drawn, 'text', JUNK))).toBeNull()
    const had = board.tally.of('sam')
    expect(had).toBeGreaterThan(JUNK.length)
    transactFor(board.ydoc, cause, () => setField(board.ydoc, drawn, 'text', text))
    board.budget.settle()
    return { ...board, had }
  }
  const COPY: Record<string, LayerSpec> = {
    main: ['COMPONENT', 'page'],
    leaf: ['TEXT', 'main', { text: 'a' }],
    i: ['INSTANCE', 'page', { componentId: 'main' }],
    'Ii;leaf': ['TEXT', 'i', { text: 'a' }]
  }
  const SPEC: Record<string, LayerSpec> = {
    spec: ['SPEC', 'page'],
    table: ['FRAME', 'spec'],
    cell: ['TEXT', 'table', { text: 'a' }]
  }

  test.each([
    ['a copy in an instance', COPY, 'Ii;leaf'],
    ['a cell of a table in a spec', SPEC, 'cell']
  ] as const)('%s', (_name, layers, drawn) => {
    // As the host's app does after a change of somebody else's.
    const { tally, had } = overwritten(layers, drawn, new Set(['tim']), JUNK.toUpperCase())
    expect(tally.of('sam')).toBeGreaterThan(had * 0.99)
    expect(tally.of('tim')).toBeLessThan(4 * KB)
  })

  test('but only as far as it is still there', () => {
    const { tally, had } = overwritten(COPY, 'Ii;leaf', new Set(['tim']))
    expect(tally.of('sam')).toBeLessThan(had - JUNK.length)
  })

  test('and never more, where the host changes it by hand', () => {
    // A hand edit of one paint writes them all, so what the guest made may still be among them.
    const { tally, had } = overwritten(COPY, 'Ii;leaf', OWN_EDIT, JUNK.repeat(3))
    expect(tally.of('sam')).toBeGreaterThan(had * 0.99)
    expect(tally.of('sam')).toBeLessThan(had + 4 * KB)
  })

  test('nor one that went with its instance or its spec', () => {
    for (const [layers, drawn, owner] of [
      [COPY, 'Ii;leaf', 'i'],
      [SPEC, 'cell', 'spec']
    ] as const) {
      const board = start({}, layers)
      expect(board.sam.send((doc) => setField(doc, drawn, 'text', JUNK))).toBeNull()
      const had = board.tally.of('sam')
      board.ydoc.transact(() => {
        removeLayer(board.ydoc, owner)
        removeLayer(board.ydoc, drawn)
      })
      board.budget.settle()
      expect(board.tally.of('sam')).toBeLessThan(had - JUNK.length)
    }
  })
})
