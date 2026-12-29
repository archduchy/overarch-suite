import { describe, expect, test } from 'bun:test'

import { inFile } from '#collab-tests/hosting/edits'
import {
  addLayer,
  clearField,
  documentOf,
  editorOf,
  move,
  removeLayer,
  setField,
  type LayerSpec
} from '#collab-tests/hosting/layers'
import type * as Y from 'yjs'

const NOT_THEIRS = 'It changes something guests cannot change'
const showing = (parent: string, componentId: string): LayerSpec => [
  'INSTANCE',
  parent,
  { componentId }
]
/** A document with what older apps left in it, which no guest may make. */
const document = () =>
  documentOf({
    card: ['COMPONENT', 'page'],
    group: ['GROUP', 'page'],
    frame: ['FRAME', 'page'],
    broken: showing('page', 'group'),
    loop: ['COMPONENT', 'page'],
    'loop-in': showing('loop', 'loop')
  })
type Step = (doc: Y.Doc) => void

describe('what the document held before', () => {
  test.each<[string, Step, Step]>([
    [
      'an instance of no component, removed',
      (doc) => removeLayer(doc, 'broken'),
      (doc) => addLayer(doc, 'broken', showing('page', 'group'))
    ],
    [
      'an instance of no component, swapped',
      (doc) => setField(doc, 'broken', 'componentId', 'card'),
      (doc) => setField(doc, 'broken', 'componentId', 'group')
    ],
    [
      'an instance of no component, detached',
      (doc) => {
        setField(doc, 'broken', 'type', 'FRAME')
        clearField(doc, 'broken', 'componentId')
      },
      (doc) => {
        setField(doc, 'broken', 'type', 'INSTANCE')
        setField(doc, 'broken', 'componentId', 'group')
      }
    ],
    [
      'a component in itself, its instance removed',
      (doc) => removeLayer(doc, 'loop-in'),
      (doc) => addLayer(doc, 'loop-in', showing('loop', 'loop'))
    ],
    [
      'a component in itself, removed with its instance',
      (doc) => {
        removeLayer(doc, 'loop')
        removeLayer(doc, 'loop-in')
      },
      (doc) => {
        addLayer(doc, 'loop', ['COMPONENT', 'page'])
        addLayer(doc, 'loop-in', showing('loop', 'loop'))
      }
    ],
    [
      'a component in itself, its instance moved out',
      (doc) => move(doc, 'loop-in', 'page', 50),
      (doc) => move(doc, 'loop-in', 'loop', 51)
    ]
  ])('may come back with an undo: %s', (_, change, back) => {
    const sam = editorOf(document())
    expect([sam.send(change), sam.send(back)]).toEqual([null, null])
  })

  test('may come back with an undo: layers in each other', () => {
    const ydoc = document()
    move(ydoc, 'frame', 'group', 9)
    move(ydoc, 'group', 'frame', 9)
    const sam = editorOf(ydoc)
    expect(sam.send((doc) => removeLayer(doc, 'frame'))).toBeNull()
    const back = sam.send((doc) => {
      addLayer(doc, 'frame', ['FRAME', 'page'])
      move(doc, 'frame', 'group', 9)
    })
    expect(back).toBeNull()
  })

  test('may come back with an undo: data of a file that names a layer detached since', () => {
    const ydoc = document()
    const guid = { sessionID: 5, localID: 5 }
    const component = { sessionID: 1, localID: 1 }
    const holds = inFile({
      symbolOverrides: [{ overriddenSymbolID: component, guidPath: { guids: [guid] } }]
    })
    const source = { ...inFile({}), id: '5:5' }
    addLayer(ydoc, 'named', ['INSTANCE', 'page', { componentId: 'card', source }])
    const holder: LayerSpec = ['INSTANCE', 'page', { componentId: 'card', source: holds }]
    addLayer(ydoc, 'holder', holder)
    const sam = editorOf(ydoc)
    expect(sam.send((doc) => removeLayer(doc, 'holder'))).toBeNull()
    const detached = sam.send((doc) => {
      setField(doc, 'named', 'type', 'FRAME')
      setField(doc, 'named', 'componentId', null)
    })
    expect(detached).toBeNull()
    expect(sam.send((doc) => addLayer(doc, 'holder', holder))).toBeNull()
  })

  test('is no leave to make the same anew elsewhere', () => {
    const ydoc = document()
    expect(editorOf(ydoc).send((doc) => removeLayer(doc, 'broken'))).toBeNull()
    const add = (id: string, layer: LayerSpec) =>
      editorOf(ydoc).send((doc) => addLayer(doc, id, layer))
    expect(add('other', showing('page', 'frame'))).toBeString()
    expect(add('in-card', showing('card', 'card'))).toBeString()
  })
})

describe('the right to take a type back', () => {
  const toGroup: Step = (doc) => setField(doc, 'frame', 'type', 'GROUP')

  test('ends once someone else has changed the type, and the guest has heard', () => {
    const ydoc = document()
    const sam = editorOf(ydoc)
    expect(sam.send(toGroup)).toBeNull()
    expect(sam.send((doc) => setField(doc, 'frame', 'type', 'FRAME'))).toBeNull()
    ydoc.transact(() => {
      setField(ydoc, 'frame', 'type', 'COMPONENT')
      addLayer(ydoc, 'shows', showing('page', 'frame'))
    })
    sam.hear()
    expect(sam.send(toGroup)).toBe(NOT_THEIRS)
  })

  test('holds while the guest cannot have heard', () => {
    const ydoc = document()
    const sam = editorOf(ydoc)
    const late = sam.edit(toGroup)
    setField(ydoc, 'frame', 'type', 'COMPONENT')
    expect(sam.arrive(late)).toBeNull()
    expect(sam.send((doc) => setField(doc, 'frame', 'type', 'FRAME'))).toBeNull()
  })

  test("outlasts a reload, which gives a person's app another client", () => {
    const ydoc = document()
    const before = editorOf(ydoc, undefined, 'sam')
    expect(before.send((doc) => addLayer(doc, 'mine', ['FRAME', 'page']))).toBeNull()
    for (const id of ['mine', 'frame'])
      expect(before.send((doc) => setField(doc, id, 'type', 'COMPONENT'))).toBeNull()
    const after = editorOf(ydoc, undefined, 'sam')
    for (const id of ['mine', 'frame']) {
      const back: Step = (doc) => setField(doc, id, 'type', 'FRAME')
      expect(editorOf(ydoc, undefined, 'kim').send(back)).toBe(NOT_THEIRS)
      expect(after.send(back)).toBeNull()
    }
  })
})
