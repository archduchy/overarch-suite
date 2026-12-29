import { describe, expect, test } from 'bun:test'

import { fields, mapOf } from '#collab-tests/hosting/edits'
import {
  addLayer,
  documentOf,
  move,
  removeLayer,
  setField,
  type LayerSpec
} from '#collab-tests/hosting/layers'
import { boardOf, KB } from '#collab-tests/hosting/sizes'
import { shownLayers } from '#collab/hosting/gate/shown'
import { BUILT_LAYER_BYTES } from '#collab/hosting/gate/shown/amount'
import { weigh } from '#collab/hosting/gate/shown/weight'
import { SIZE_LIMITS } from '#collab/hosting/size/budget'
import { glyphOutlines, writeGlyphs } from '#collab/node/glyphs'
import * as Y from 'yjs'

const MB = 1024 * KB
const drawing = (points: number) => ({
  vertices: Array.from({ length: points }, (_, index) => ({ x: index + 0.5, y: index / 2 })),
  segments: [],
  regions: []
})
const LARGE = drawing(2000)
const LARGE_BYTES = weigh(LARGE)
const FILLS = Array.from({ length: 100 }, () => ({
  type: 'SOLID',
  color: { r: 1, g: 0, b: 0, a: 1 },
  opacity: 1,
  visible: true
}))
const OUTLINE = new Uint8Array(200_000)
const LETTERS = Array.from({ length: 100 }, () => ({
  commandsBlob: OUTLINE,
  x: 0,
  y: 0,
  fontSize: 1
}))
const long = (length: number) => 'x'.repeat(length)

/** A board of the real size with some components of the host. */
const start = (layers: Record<string, LayerSpec> = {}) =>
  boardOf(
    documentOf({
      box: ['RECTANGLE', 'page'],
      plain: ['COMPONENT', 'page'],
      leaf: ['RECTANGLE', 'plain'],
      heavy: ['COMPONENT', 'page'],
      drawn: ['VECTOR', 'heavy', { vectorNetwork: LARGE }],
      ...layers
    }),
    SIZE_LIMITS
  )

function instances(doc: Y.Doc, component: string, count: number, extra: () => object = () => ({})) {
  for (let index = 0; index < count; index++)
    addLayer(doc, `${component}-${index}`, [
      'INSTANCE',
      'page',
      { componentId: component, ...extra() }
    ])
}
const overriding = (entries: Record<string, unknown>) => () => ({
  instanceOverrides: mapOf(
    Object.fromEntries(
      Object.entries(entries).map(([key, value]) => [
        key.replace('|', '\u001f'),
        { defined: true, value }
      ])
    )
  )
})
/** What the instances of a test stand for, at the least. */
const built = (count: number, layers: number, bytes = 0) =>
  count * (layers * BUILT_LAYER_BYTES + bytes)

describe('what instances stand for', () => {
  /** Edits after each of which the host makes at least so much more than the guest sent. */
  const WAYS: Record<string, { edits: ((doc: Y.Doc) => void)[]; makes: number }> = {
    'a large drawing': {
      edits: [(doc) => instances(doc, 'heavy', 50)],
      makes: built(50, 1, LARGE_BYTES)
    },
    'many layers of middling size': {
      edits: [
        (doc) => {
          addLayer(doc, 'c', ['COMPONENT', 'page'])
          for (let index = 0; index < 100; index++)
            addLayer(doc, `m${index}`, ['VECTOR', 'c', { vectorNetwork: drawing(40) }])
        },
        (doc) => instances(doc, 'c', 20)
      ],
      makes: built(20, 100, 100 * weigh(drawing(40)))
    },
    'a long text': {
      edits: [
        (doc) => {
          addLayer(doc, 'c', ['COMPONENT', 'page'])
          addLayer(doc, 't', ['TEXT', 'c', { text: long(100_000) }])
        },
        (doc) => instances(doc, 'c', 20)
      ],
      makes: built(20, 1, weigh(long(100_000)))
    },
    'a component that grows once it has instances': {
      edits: [
        (doc) => instances(doc, 'plain', 50),
        (doc) => addLayer(doc, 'late', ['VECTOR', 'plain', { vectorNetwork: LARGE }])
      ],
      makes: built(50, 2, LARGE_BYTES)
    },
    'a layer in a component that grows': {
      edits: [(doc) => instances(doc, 'plain', 50), (doc) => setField(doc, 'leaf', 'fills', FILLS)],
      makes: built(50, 1, weigh(FILLS))
    },
    'a layer in a component that is given a long name': {
      edits: [
        (doc) => instances(doc, 'plain', 50),
        (doc) => setField(doc, 'leaf', 'name', long(100_000))
      ],
      makes: built(50, 1, weigh(long(100_000)))
    },
    'fields of the component itself': {
      edits: [
        (doc) => instances(doc, 'plain', 50),
        (doc) => setField(doc, 'plain', 'fills', FILLS)
      ],
      makes: built(50, 1, weigh(FILLS))
    },
    'instances that show another component': {
      edits: [
        (doc) => instances(doc, 'plain', 50),
        (doc) => {
          for (let index = 0; index < 50; index++)
            setField(doc, `plain-${index}`, 'componentId', 'heavy')
        }
      ],
      makes: built(50, 1, LARGE_BYTES)
    },
    'instances in instances': {
      edits: [
        (doc) => {
          addLayer(doc, 'c', ['COMPONENT', 'page'])
          for (const id of ['a', 'b'])
            addLayer(doc, id, ['INSTANCE', 'c', { componentId: 'heavy' }])
        },
        (doc) => instances(doc, 'c', 20)
      ],
      makes: built(20, 4, 2 * LARGE_BYTES)
    },
    'another component put in the place of one inside': {
      edits: [
        (doc) => {
          addLayer(doc, 'c', ['COMPONENT', 'page'])
          addLayer(doc, 'a', ['INSTANCE', 'c', { componentId: 'plain' }])
        },
        (doc) => instances(doc, 'c', 20, overriding({ 'a|componentId': 'heavy' }))
      ],
      makes: built(20, 2, LARGE_BYTES)
    },
    'a component given to a property': {
      edits: [
        (doc) => {
          addLayer(doc, 'c', ['COMPONENT', 'page'])
          const componentPropertyReferences = [{ propertyId: 'p', field: 'INSTANCE_SWAP' }]
          addLayer(doc, 'a', [
            'INSTANCE',
            'c',
            { componentId: 'plain', componentPropertyReferences }
          ])
        },
        (doc) => instances(doc, 'c', 20, () => ({ componentPropertyAssignments: { p: 'heavy' } }))
      ],
      makes: built(20, 2, LARGE_BYTES)
    },
    'a short override of a long text, and a long one of a short text': {
      edits: [
        (doc) => {
          addLayer(doc, 'c', ['COMPONENT', 'page'])
          for (const id of ['a', 'b', 'd']) addLayer(doc, id, ['TEXT', 'c', { text: id }])
        },
        (doc) => instances(doc, 'c', 20, overriding({ 'a|text': long(50_000) }))
      ],
      makes: built(20, 3, weigh(long(50_000)))
    },
    'one outline that many letters name': {
      edits: [
        (doc) => {
          const derivedTextGlyphs = writeGlyphs(glyphOutlines(doc), LETTERS)
          addLayer(doc, 't', ['TEXT', 'page', { text: 'a', derivedTextGlyphs }])
        }
      ],
      makes: 100 * 200_000
    },
    'an outline that comes after the letters': {
      edits: [
        (doc) => {
          const derivedTextGlyphs = writeGlyphs(glyphOutlines(new Y.Doc()), LETTERS)
          addLayer(doc, 't', ['TEXT', 'page', { text: 'a', derivedTextGlyphs }])
        },
        (doc) => writeGlyphs(glyphOutlines(doc), LETTERS)
      ],
      makes: 100 * 200_000
    }
  }
  test.each(Object.entries(WAYS))('counts for its guest: %s', (_name, { edits, makes }) => {
    const { guest, tally, recount } = start()
    const sam = guest('sam')
    for (const edit of edits) expect(sam.send(edit)).toBeNull()
    const made = tally.of('sam') - recount().of('sam')
    expect(made).toBeGreaterThanOrEqual(makes)
    // Nor is it far more, which an honest guest would miss.
    expect(made).toBeLessThan(makes * 1.3)
  })

  test('is refused where it is too much, in one edit or in many', () => {
    const { guest, tally } = start()
    const sam = guest('sam')
    const most = Math.ceil(SIZE_LIMITS.guest / LARGE_BYTES)
    expect(sam.send((doc) => instances(doc, 'heavy', most))).toBe('instances')
    expect(sam.send((doc) => instances(doc, 'plain', most))).toBeNull()
    const turn = (doc: Y.Doc) => {
      for (let index = 0; index < most; index++)
        setField(doc, `plain-${index}`, 'componentId', 'heavy')
    }
    expect(sam.send(turn)).toBe('instances')
    expect(
      sam.send((doc) => addLayer(doc, 'late', ['VECTOR', 'plain', { vectorNetwork: LARGE }]))
    ).toBe('instances')
    expect(tally.of('sam')).toBeLessThan(100 * MB)
  })

  test('counts characters typed into a component that has instances', () => {
    const { guest } = start()
    const sam = guest('sam')
    expect(
      sam.send((doc) => {
        addLayer(doc, 'c', ['COMPONENT', 'page'])
        addLayer(doc, 'spec', ['FRAME', 'c', { specSource: new Y.Text('a') }])
        instances(doc, 'c', 500)
      })
    ).toBeNull()
    const type = sam.send((doc) => {
      const text = fields(doc, 'nodes', 'spec').get('specSource')
      if (text instanceof Y.Text) text.insert(0, long(1_000_000))
    })
    expect(type).toBe('instances')
  })

  test('has no end where a component is put into itself', () => {
    const { guest } = start({
      c: ['COMPONENT', 'page'],
      a: ['INSTANCE', 'c', { componentId: 'plain' }]
    })
    const sam = guest('sam')
    const loop = sam.send((doc) =>
      fields(doc, 'nodes', 'a').set('componentPropertyAssignments', { p: 'c' })
    )
    // Nothing in it leaves anything to that property, so it does nothing.
    expect(loop).toBeNull()
    expect(sam.send((doc) => instances(doc, 'c', 1))).toBeNull()
    const swap = sam.send((doc) => {
      addLayer(doc, 'd', ['COMPONENT', 'page'])
      addLayer(doc, 'e', [
        'INSTANCE',
        'd',
        { componentId: 'c', ...overriding({ 'a|componentId': 'd' })() }
      ])
      instances(doc, 'd', 1)
    })
    expect(swap).toBe('instances')
  })

  test('is nothing where the layers come along', () => {
    const { guest, tally, recount } = start()
    const sam = guest('sam')
    const whole = sam.send((doc) => {
      instances(doc, 'heavy', 20)
      for (let index = 0; index < 20; index++)
        addLayer(doc, `Iheavy-${index};drawn`, [
          'VECTOR',
          `heavy-${index}`,
          { vectorNetwork: LARGE }
        ])
    })
    expect(whole).toBeNull()
    expect(tally.of('sam')).toBe(recount().of('sam'))
  })

  test('takes no new layer whose ID, which every copy has in its own, is a long text', () => {
    const { ydoc, guest } = start()
    const name = long(200)
    const add = (doc: Y.Doc, id: string) => addLayer(doc, id, ['RECTANGLE', 'plain'])
    expect(() => guest('sam').send((doc) => add(doc, name))).toThrow()
    expect(() => guest('sam').send((doc) => add(doc, `Iplain-1;${name}`))).toThrow()
    // One the document had may still be put back, as an undo does.
    ydoc.transact(() => add(ydoc, name))
    ydoc.transact(() => removeLayer(ydoc, name))
    expect(guest('sam').send((doc) => add(doc, name))).toBeNull()
  })

  test('finds a copy that is taken out of its instance', () => {
    const { ydoc, guest } = start({
      c: ['COMPONENT', 'page'],
      f: ['FRAME', 'c'],
      a: ['INSTANCE', 'f', { componentId: 'heavy' }],
      Iadrawn: ['FRAME', 'page'],
      i: ['INSTANCE', 'page', { componentId: 'c' }],
      'Ii;f': ['FRAME', 'i'],
      'Ii;a': ['INSTANCE', 'Ii;f', { componentId: 'heavy' }]
    })
    guest('sam')
    const layers = shownLayers(ydoc)
    const before = layers.missing().bytes
    move(ydoc, 'Ii;f', 'page')
    // The instance lacks both again, and the copy has nobody left who answers for it.
    expect(layers.missing().bytes - before).toBeGreaterThanOrEqual(built(1, 1, LARGE_BYTES))
  })
})

describe('what counted for a guest is given back', () => {
  /** A board where Sam has added instances without their layers. */
  function charged() {
    const board = start()
    const [sam, ann] = [board.guest('sam'), board.guest('ann')]
    expect(sam.send((doc) => instances(doc, 'heavy', 20))).toBeNull()
    const made = () => board.tally.of('sam') - board.recount().of('sam')
    expect(made()).toBeGreaterThan(20 * LARGE_BYTES)
    return { ...board, sam, ann, made }
  }
  const total = ({ tally, recount }: ReturnType<typeof charged>) =>
    tally.total().bytes - recount().total().bytes

  test('when another guest adds the layers', () => {
    const board = charged()
    const annHad = board.tally.of('ann') - board.recount().of('ann')
    const added = board.ann.send((doc) => {
      for (let index = 0; index < 20; index++)
        addLayer(doc, `Iheavy-${index};drawn`, [
          'VECTOR',
          `heavy-${index}`,
          { vectorNetwork: LARGE }
        ])
    })
    expect(added).toBeNull()
    expect(board.made()).toBe(0)
    expect(board.tally.of('ann') - board.recount().of('ann')).toBe(annHad)
    expect(total(board)).toBe(0)
  })

  test('when another guest deletes the instances', () => {
    const board = charged()
    const deleted = board.ann.send((doc) => {
      for (let index = 0; index < 20; index++) removeLayer(doc, `heavy-${index}`)
    })
    expect(deleted).toBeNull()
    expect(board.made()).toBe(0)
    expect(total(board)).toBe(0)
  })

  test('when the host deletes the instances', () => {
    const board = charged()
    board.ydoc.transact(() => {
      for (let index = 0; index < 20; index++) removeLayer(board.ydoc, `heavy-${index}`)
    })
    board.budget.settle()
    expect(board.made()).toBe(0)
    expect(total(board)).toBe(0)
  })

  test('when the guest takes the instances back', () => {
    const board = charged()
    const undone = board.sam.send((doc) => {
      for (let index = 0; index < 20; index++) removeLayer(doc, `heavy-${index}`)
    })
    expect(undone).toBeNull()
    expect(board.made()).toBe(0)
  })

  test('but not when the app of the host makes the layers', () => {
    const board = charged()
    const made = board.made()
    board.ydoc.transact(() => {
      for (let index = 0; index < 20; index++)
        addLayer(board.ydoc, `Iheavy-${index};drawn`, [
          'VECTOR',
          `heavy-${index}`,
          { vectorNetwork: LARGE }
        ])
    })
    board.budget.settle()
    expect(board.made()).toBe(made)
  })

  test('each to whom it counted for, where several added to it', () => {
    const board = charged()
    const samHad = board.made()
    const annHas = () => board.tally.of('ann') - board.recount().of('ann')
    expect(
      board.ann.send((doc) => addLayer(doc, 'late', ['VECTOR', 'heavy', { vectorNetwork: LARGE }]))
    ).toBeNull()
    expect(annHas()).toBeGreaterThan(20 * LARGE_BYTES)
    expect(board.made()).toBe(samHad)
    expect(board.sam.send((doc) => removeLayer(doc, 'late'))).toBeNull()
    expect(board.made() + annHas()).toBe(samHad)
    expect(
      board.sam.send((doc) => {
        for (let index = 0; index < 20; index++) removeLayer(doc, `heavy-${index}`)
      })
    ).toBeNull()
    expect(board.made() + annHas()).toBe(0)
    expect(total(board)).toBe(0)
  })
})
