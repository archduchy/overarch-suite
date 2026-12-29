import { describe, expect, test } from 'bun:test'

import { fields, mapOf, nested, part } from '#collab-tests/hosting/edits'
import {
  addLayer,
  clearField,
  documentOf,
  editorOf,
  move,
  removeLayer,
  setField
} from '#collab-tests/hosting/layers'
import * as Y from 'yjs'

/** A card with an instance of it, a kit that holds an instance of the card, and loose layers. */
const document = () =>
  documentOf({
    card: ['COMPONENT', 'page'],
    body: ['RECTANGLE', 'card'],
    inst: ['INSTANCE', 'page', { componentId: 'card' }],
    'inst-body': ['RECTANGLE', 'inst'],
    kit: ['COMPONENT', 'page'],
    'kit-card': ['INSTANCE', 'kit', { componentId: 'card' }],
    'kit-card-body': ['RECTANGLE', 'kit-card'],
    set: ['COMPONENT_SET', 'page'],
    small: ['COMPONENT', 'set'],
    large: ['COMPONENT', 'set'],
    broken: ['INSTANCE', 'page', { componentId: 'group' }],
    group: ['GROUP', 'page'],
    frame: ['FRAME', 'page'],
    box: ['RECTANGLE', 'page'],
    style: ['RECTANGLE', 'page', { sharedStyleType: 'FILL', internalOnly: true }]
  })

type Change = (doc: Y.Doc) => void
type Case = [what: string, change: Change]
const instance = (doc: Y.Doc, id: string, parent: string, componentId: unknown) =>
  addLayer(doc, id, ['INSTANCE', parent, { componentId }])
const retype =
  (id: string, type: string): Change =>
  (doc) =>
    setField(doc, id, 'type', type)

const REFUSED: Case[] = [
  [
    'a layer in an instance that names the one it was copied from',
    (doc) => addLayer(doc, 'copy', ['TEXT', 'inst', { componentId: 'body' }])
  ],
  [
    'a layer that names another to be put in an instance later',
    (doc) => setField(doc, 'box', 'componentId', 'body')
  ],
  ['an instance turned into a frame that still shows its component', retype('inst', 'FRAME')],
  ...['DOCUMENT', 'VARIABLE', 'VARIABLE_SET', 'SYMBOL', 'NONE', 'constructor', 'frame'].map(
    (type): Case => [`a layer of the unknown type ${type}`, retype('box', type)]
  ),
  ['a new layer of an unknown type', (doc) => addLayer(doc, 'new', ['WIDGET', 'page'])],
  ['a component turned into a frame', retype('card', 'FRAME')],
  ['a component turned into a group', retype('card', 'GROUP')],
  ['a component turned into a set', retype('card', 'COMPONENT_SET')],
  ['a component turned into an instance', retype('card', 'INSTANCE')],
  ['a set turned into a frame', retype('set', 'FRAME')],
  ['a frame turned into a set', retype('frame', 'COMPONENT_SET')],
  ['a frame turned into an instance', retype('frame', 'INSTANCE')],
  [
    'a component put in the place of itself as a frame',
    (doc) => addLayer(doc, 'card', ['FRAME', 'page'])
  ],
  [
    'a component made anew while its old fields are set too',
    (doc) => {
      const old = fields(doc, 'nodes', 'card')
      addLayer(doc, 'card', ['FRAME', 'page'])
      old.set('type', 'COMPONENT')
    }
  ],
  [
    'a page put in the place of itself as a frame',
    (doc) => addLayer(doc, 'page', ['FRAME', 'root'])
  ],
  ['an instance of a frame', (doc) => setField(doc, 'inst', 'componentId', 'frame')],
  ['an instance of a page', (doc) => setField(doc, 'inst', 'componentId', 'page')],
  ['an instance of a set', (doc) => setField(doc, 'inst', 'componentId', 'set')],
  ['an instance of itself', (doc) => setField(doc, 'inst', 'componentId', 'inst')],
  ['an instance of nothing any more', (doc) => clearField(doc, 'inst', 'componentId')],
  ['an instance of null', (doc) => setField(doc, 'inst', 'componentId', null)],
  ['a new instance of a frame', (doc) => instance(doc, 'new', 'page', 'frame')],
  [
    'a new instance of a new frame',
    (doc) => {
      addLayer(doc, 'new-frame', ['FRAME', 'page'])
      instance(doc, 'new', 'page', 'new-frame')
    }
  ],
  ['an instance moved into its component', (doc) => move(doc, 'inst', 'card')],
  ['a component moved into an instance of it', (doc) => move(doc, 'card', 'inst')],
  ['a new instance in its component', (doc) => instance(doc, 'new', 'card', 'card')],
  [
    'a new instance deep in its component',
    (doc) => {
      addLayer(doc, 'outer', ['FRAME', 'card'])
      addLayer(doc, 'inner', ['FRAME', 'outer'])
      instance(doc, 'new', 'inner', 'card')
    }
  ],
  ['a component in itself by way of another', (doc) => instance(doc, 'new', 'card', 'kit')],
  [
    'an instance that comes to show what it is in',
    (doc) => setField(doc, 'kit-card', 'componentId', 'kit')
  ],
  [
    'two components that hold each other',
    (doc) => {
      instance(doc, 'one', 'small', 'large')
      instance(doc, 'two', 'large', 'small')
    }
  ],
  [
    'a frame with an instance moved into its component',
    (doc) => {
      move(doc, 'inst', 'frame')
      move(doc, 'frame', 'card')
    }
  ],
  ['an instance under its component by an older move', (doc) => move(doc, 'inst', 'card', 0)],
  ['a style of an unknown kind', (doc) => setField(doc, 'style', 'sharedStyleType', 'NOPE')],
  ['a style made something else', (doc) => setField(doc, 'style', 'sharedStyleType', 'TEXT')],
  ['a layer made a style', (doc) => setField(doc, 'box', 'sharedStyleType', 'FILL')],
  [
    'a new style that is drawn',
    (doc) => addLayer(doc, 'new', ['RECTANGLE', 'page', { sharedStyleType: 'FILL' }])
  ],
  [
    'a new layer left out of the file',
    (doc) => addLayer(doc, 'new', ['FRAME', 'page', { internalOnly: true }])
  ],
  ['a layer put in itself', (doc) => move(doc, 'frame', 'frame')],
  [
    'two layers put in each other',
    (doc) => {
      move(doc, 'frame', 'group')
      move(doc, 'group', 'frame')
    }
  ],
  [
    'new layers that hold each other in a ring',
    (doc) => {
      addLayer(doc, 'one', ['FRAME', 'three'])
      addLayer(doc, 'two', ['FRAME', 'one'])
      addLayer(doc, 'three', ['FRAME', 'two'])
    }
  ],
  ['a page put in what it holds', (doc) => move(doc, 'page', 'frame')],
  ['a layer left out of the file', (doc) => setField(doc, 'frame', 'internalOnly', true)],
  ['its only page left out of the file', (doc) => setField(doc, 'page', 'internalOnly', true)],
  ['a style drawn', (doc) => clearField(doc, 'style', 'internalOnly')]
]

const TAKEN: Case[] = [
  ['a frame made a component', retype('frame', 'COMPONENT')],
  ['a group made a frame', retype('group', 'FRAME')],
  ['a box made a star', retype('box', 'STAR')],
  [
    'an instance detached',
    (doc) => {
      setField(doc, 'inst', 'type', 'FRAME')
      clearField(doc, 'inst', 'componentId')
    }
  ],
  ['an instance swapped', (doc) => setField(doc, 'inst', 'componentId', 'kit')],
  ['an instance of a component that is gone', (doc) => instance(doc, 'new', 'page', 'gone')],
  [
    'an instance nested in another',
    (doc) => {
      instance(doc, 'kit-inst', 'page', 'kit')
      instance(doc, 'new', 'kit-inst', 'kit-card')
    }
  ],
  ['a copy of an instance that shows a group', (doc) => instance(doc, 'new', 'page', 'group')],
  ['a copy of an instance that shows nothing', (doc) => instance(doc, 'new', 'page', null)],
  [
    'a component made around layers, with an instance of it',
    (doc) => {
      addLayer(doc, 'new', ['COMPONENT', 'page'])
      move(doc, 'box', 'new')
      instance(doc, 'new-inst', 'page', 'new')
    }
  ],
  [
    'components combined as variants',
    (doc) => {
      addLayer(doc, 'new', ['COMPONENT_SET', 'page'])
      move(doc, 'card', 'new')
      move(doc, 'kit', 'new')
    }
  ],
  [
    'a component copied with what it holds',
    (doc) => {
      addLayer(doc, 'kit-2', ['COMPONENT', 'page'])
      instance(doc, 'kit-2-card', 'kit-2', 'card')
      addLayer(doc, 'kit-2-card-body', ['RECTANGLE', 'kit-2-card'])
    }
  ],
  ['a layer moved into a component', (doc) => move(doc, 'box', 'card')],
  [
    'an instance in a component and out again, and then made one of it',
    (doc) => {
      setField(doc, 'inst', 'componentId', 'large')
      move(doc, 'inst', 'card', 100)
      move(doc, 'inst', 'page', 101)
      setField(doc, 'inst', 'componentId', 'card')
    }
  ],
  ['a layer moved out of a component', (doc) => move(doc, 'body', 'page')],
  ['an instance moved into another component', (doc) => move(doc, 'inst', 'kit')],
  ['an instance of one variant in another', (doc) => instance(doc, 'new', 'small', 'large')],
  ['a layer in a component removed', (doc) => removeLayer(doc, 'body')],
  ['a component with instances removed', (doc) => removeLayer(doc, 'card')],
  [
    'a component with instances kept on a hidden page',
    (doc) => {
      addLayer(doc, 'hidden', ['CANVAS', 'root', { internalOnly: true }])
      move(doc, 'card', 'hidden')
      setField(doc, 'card', 'deletedFrom', ['page'])
    }
  ],
  [
    'a new style',
    (doc) => addLayer(doc, 'new', ['TEXT', 'page', { sharedStyleType: 'TEXT', internalOnly: true }])
  ],
  ['a style renamed', (doc) => setField(doc, 'style', 'name', 'Accent')]
]

describe('the kinds of layers a guest makes', () => {
  test.each(REFUSED)('may not be %s', (_what, change) => {
    const ydoc = document()
    const before = Y.encodeStateAsUpdateV2(ydoc)
    expect(editorOf(ydoc).send(change)).toBeString()
    expect(Y.encodeStateAsUpdateV2(ydoc)).toEqual(before)
  })

  test.each(TAKEN)('may be %s', (_what, change) => {
    expect(editorOf(document()).send(change)).toBeNull()
  })
})

describe('a guest that takes back an edit of its own', () => {
  const undone: [what: string, edit: Change, undo: Change][] = [
    ['a component made of a frame', retype('frame', 'COMPONENT'), retype('frame', 'FRAME')],
    [
      'a detached instance',
      TAKEN[3][1],
      (doc) => {
        setField(doc, 'inst', 'type', 'INSTANCE')
        setField(doc, 'inst', 'componentId', 'card')
      }
    ],
    ['a swap', TAKEN[4][1], (doc) => setField(doc, 'inst', 'componentId', 'card')],
    [
      'a removed component',
      (doc) => {
        removeLayer(doc, 'card')
        removeLayer(doc, 'body')
      },
      (doc) => {
        addLayer(doc, 'card', ['COMPONENT', 'page'])
        addLayer(doc, 'body', ['RECTANGLE', 'card'])
      }
    ],
    [
      'a removed instance',
      (doc) => removeLayer(doc, 'inst'),
      (doc) => instance(doc, 'inst', 'page', 'card')
    ],
    [
      'a removed set',
      (doc) => removeLayer(doc, 'set'),
      (doc) => addLayer(doc, 'set', ['COMPONENT_SET', 'page'])
    ],
    [
      'a removed group that an instance names',
      (doc) => removeLayer(doc, 'group'),
      (doc) => addLayer(doc, 'group', ['GROUP', 'page'])
    ]
  ]
  test.each(undone)('has %s taken, and again', (_what, edit, undo) => {
    const sam = editorOf(document())
    expect(sam.send(edit)).toBeNull()
    expect(sam.send(undo)).toBeNull()
    expect(sam.send(edit)).toBeNull()
    expect(sam.send(undo)).toBeNull()
  })

  test('has an own instance back that was detached before it was ever sent', () => {
    const sam = editorOf(document())
    expect(sam.send((doc) => addLayer(doc, 'new', ['FRAME', 'page']))).toBeNull()
    const undo = (doc: Y.Doc) => {
      setField(doc, 'new', 'type', 'INSTANCE')
      setField(doc, 'new', 'componentId', 'card')
    }
    expect(sam.send(undo)).toBeNull()
  })

  test('may undo a component others placed meanwhile', () => {
    const ydoc = document()
    const sam = editorOf(ydoc)
    expect(sam.send(retype('frame', 'COMPONENT'))).toBeNull()
    instance(ydoc, 'placed', 'page', 'frame')
    sam.hear()
    expect(sam.send(retype('frame', 'FRAME'))).toBeNull()
  })
})

describe('edits built up over several updates', () => {
  const steps: [what: string, ...changes: Change[]][] = [
    [
      'a component removed and brought back as a frame',
      (doc) => removeLayer(doc, 'card'),
      (doc) => addLayer(doc, 'card', ['FRAME', 'page'])
    ],
    [
      'a component removed, brought back, and turned into a frame',
      (doc) => removeLayer(doc, 'card'),
      (doc) => addLayer(doc, 'card', ['COMPONENT', 'page']),
      retype('card', 'FRAME')
    ],
    [
      'a frame made a component and then an instance',
      retype('frame', 'COMPONENT'),
      retype('frame', 'INSTANCE')
    ],
    [
      'an instance of nothing, and then a frame for it',
      (doc) => instance(doc, 'new', 'page', 'later'),
      (doc) => addLayer(doc, 'later', ['FRAME', 'page'])
    ],
    [
      'a frame in a component, and then an instance of it in there',
      (doc) => addLayer(doc, 'inner', ['FRAME', 'card']),
      (doc) => move(doc, 'inst', 'inner')
    ],
    [
      'two components one after the other in each other',
      (doc) => instance(doc, 'one', 'small', 'large'),
      (doc) => instance(doc, 'two', 'large', 'small')
    ],
    [
      'an instance of a component to come, which holds it',
      (doc) => instance(doc, 'new', 'frame', 'later'),
      (doc) => {
        addLayer(doc, 'later', ['COMPONENT', 'page'])
        move(doc, 'frame', 'later')
      }
    ],
    [
      'a frame in another, and then that one in it',
      (doc) => move(doc, 'frame', 'group'),
      (doc) => move(doc, 'group', 'frame')
    ],
    [
      'a layer of its own that is hidden once it is there',
      (doc) => addLayer(doc, 'mine', ['FRAME', 'page']),
      (doc) => setField(doc, 'mine', 'internalOnly', true)
    ],
    [
      'a style of its own that is no style any more',
      (doc) =>
        addLayer(doc, 'mine', ['TEXT', 'page', { sharedStyleType: 'TEXT', internalOnly: true }]),
      (doc) => clearField(doc, 'mine', 'sharedStyleType')
    ],
    [
      'an instance back in its component once the layer around it goes',
      (doc) => {
        move(doc, 'inst', 'card', 100)
        move(doc, 'inst', 'frame', 101)
      },
      (doc) => removeLayer(doc, 'frame')
    ],
    [
      'a page of its own hidden once it is the last',
      (doc) => addLayer(doc, 'mine', ['CANVAS', 'root']),
      (doc) => removeLayer(doc, 'page'),
      (doc) => setField(doc, 'mine', 'internalOnly', true)
    ]
  ]
  test.each(steps)('end before %s', (_what, ...changes) => {
    const sam = editorOf(document())
    const last = changes.pop()
    if (!last) throw new Error('Expected a step')
    for (const change of changes) expect(sam.send(change)).toBeNull()
    expect(sam.send(last)).toBeString()
  })
})

describe('two people at once', () => {
  const races: [what: string, host: Change, guest: Change][] = [
    [
      'both make a component of a frame',
      retype('frame', 'COMPONENT'),
      retype('frame', 'COMPONENT')
    ],
    [
      'one groups what the other makes a component',
      retype('frame', 'COMPONENT'),
      retype('frame', 'GROUP')
    ],
    [
      'one places a component whose making the other undoes',
      (doc) => {
        addLayer(doc, 'late', ['COMPONENT', 'page'])
        setField(doc, 'group', 'type', 'FRAME')
      },
      (doc) => instance(doc, 'new', 'page', 'group')
    ],
    ['both detach an instance', TAKEN[3][1], TAKEN[3][1]],
    ['one swaps what the other detaches', TAKEN[3][1], TAKEN[4][1]],
    ['one detaches what the other swaps', TAKEN[4][1], TAKEN[3][1]],
    [
      'one places a component the other removes',
      (doc) => removeLayer(doc, 'card'),
      (doc) => instance(doc, 'new', 'page', 'card')
    ],
    [
      'one removes a component the other places',
      (doc) => instance(doc, 'new', 'page', 'card'),
      (doc) => removeLayer(doc, 'card')
    ],
    [
      'each puts one component in the other',
      (doc) => instance(doc, 'theirs', 'small', 'large'),
      (doc) => instance(doc, 'mine', 'large', 'small')
    ],
    [
      'one moves an instance where the other makes its component',
      (doc) => move(doc, 'card', 'frame'),
      (doc) => move(doc, 'inst', 'frame')
    ],
    [
      'one puts an instance in a frame the other moves into its component',
      (doc) => move(doc, 'frame', 'card'),
      (doc) => move(doc, 'inst', 'frame')
    ],
    [
      'each moves one frame into the other',
      (doc) => move(doc, 'frame', 'group'),
      (doc) => move(doc, 'group', 'frame')
    ]
  ]
  test.each(races)('keep the guest on the board when %s', (_what, host, guest) => {
    const ydoc = document()
    const sam = editorOf(ydoc)
    const late = sam.edit(guest)
    ydoc.transact(() => host(ydoc))
    expect(sam.arrive(late)).toBeNull()
  })

  test('let a guest undo a detachment the other made as well', () => {
    const ydoc = document()
    const sam = editorOf(ydoc)
    const late = sam.edit(TAKEN[3][1])
    ydoc.transact(() => TAKEN[3][1](ydoc))
    expect(sam.arrive(late)).toBeNull()
    sam.hear()
    const undo = (doc: Y.Doc) => {
      setField(doc, 'inst', 'type', 'INSTANCE')
      setField(doc, 'inst', 'componentId', 'card')
    }
    expect(sam.send(undo)).toBeNull()
  })

  test('let a guest restore a frame the other made a component of', () => {
    const ydoc = document()
    const sam = editorOf(ydoc)
    const removal = sam.edit((doc) => removeLayer(doc, 'frame'))
    ydoc.transact(() => {
      setField(ydoc, 'frame', 'type', 'COMPONENT')
      instance(ydoc, 'placed', 'page', 'frame')
    })
    expect(sam.arrive(removal)).toBeNull()
    expect(sam.send((doc) => addLayer(doc, 'frame', ['FRAME', 'page']))).toBeNull()
  })
})

describe('what the document already holds', () => {
  test('stays the reason of no refusal', () => {
    const ydoc = document()
    // Two people who could not know of each other left the card in itself.
    instance(ydoc, 'loop', 'card', 'card')
    const sam = editorOf(ydoc)
    expect(sam.send((doc) => setField(doc, 'loop', 'name', 'Renamed'))).toBeNull()
    expect(sam.send((doc) => move(doc, 'loop', 'body'))).toBeNull()
    expect(sam.send((doc) => instance(doc, 'loop-2', 'card', 'card'))).toBeNull()
    expect(sam.send((doc) => instance(doc, 'new', 'page', 'card'))).toBeNull()
    expect(sam.send((doc) => addLayer(doc, 'new-box', ['RECTANGLE', 'card']))).toBeNull()
    // A component that does not hold itself yet still may not come to.
    expect(sam.send((doc) => instance(doc, 'bad', 'large', 'large'))).toBeString()
  })

  test('may be frames in each other, which hide no component in itself', () => {
    const ydoc = document()
    move(ydoc, 'frame', 'card', 2)
    move(ydoc, 'group', 'frame', 50)
    move(ydoc, 'frame', 'group', 50)
    const sam = editorOf(ydoc)
    expect(sam.send((doc) => setField(doc, 'frame', 'name', 'Renamed'))).toBeNull()
    expect(sam.send((doc) => addLayer(doc, 'new', ['FRAME', 'group']))).toBeNull()
    expect(sam.send((doc) => move(doc, 'group', 'page'))).toBeNull()
    // It was there before, so an undo may have it again; a loop of the guest's own may not be.
    expect(sam.send((doc) => move(doc, 'group', 'frame', 101))).toBeNull()
    expect(sam.send((doc) => move(doc, 'group', 'page', 102))).toBeNull()
    expect(sam.send((doc) => move(doc, 'group', 'new', 103))).toBeString()
  })

  test('may be frames in each other around where an instance goes', () => {
    const ydoc = document()
    move(ydoc, 'frame', 'card', 2)
    move(ydoc, 'group', 'frame', 50)
    move(ydoc, 'frame', 'group', 50)
    expect(editorOf(ydoc).send((doc) => move(doc, 'inst', 'group'))).toBeString()
  })

  test('may be a hidden layer, which a copy and an undo have as well', () => {
    const ydoc = document()
    const hidden = (id: string) => (doc: Y.Doc) =>
      addLayer(doc, id, ['FRAME', 'page', { internalOnly: true }])
    hidden('hidden')(ydoc)
    const sam = editorOf(ydoc)
    expect(sam.send(hidden('copy'))).toBeNull()
    expect(sam.send((doc) => removeLayer(doc, 'hidden'))).toBeNull()
    expect(sam.send(hidden('hidden'))).toBeNull()
  })
})

describe('a type Yjs will not keep', () => {
  const variables = () => {
    const ydoc = document()
    const map = mapOf({ id: 'v', name: 'V', type: 'FLOAT', collectionId: 'c' })
    map.set('valuesByMode', mapOf({ m: 1 }))
    part(ydoc, 'variables').set('v', map)
    return ydoc
  }
  /** Writes a key as a copy would that never saw what is there. */
  const setBlindly = (map: Y.Map<unknown>, key: string, value: unknown) => {
    map._map.delete(key)
    map.set(key, value)
  }

  test('does not let values of that type in', () => {
    const ydoc = variables()
    const why = editorOf(ydoc, 1).send((doc) => {
      const map = fields(doc, 'variables', 'v')
      setBlindly(map, 'type', 'STRING')
      nested(map, 'valuesByMode').set('m', 'text')
    })
    expect(why).toBeString()
    expect(nested(fields(ydoc, 'variables', 'v'), 'valuesByMode').get('m')).toBe(1)
  })

  test('does not make a layer what an instance may show', () => {
    const why = editorOf(document(), 1).send((doc) => {
      setBlindly(fields(doc, 'nodes', 'frame'), 'type', 'COMPONENT')
      setField(doc, 'inst', 'componentId', 'frame')
    })
    expect(why).toBeString()
  })
})
