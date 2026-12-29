import { describe, expect, test } from 'bun:test'

import { fields, mapOf, nested, part } from '#collab-tests/hosting/edits'
import {
  addLayer,
  clearField,
  documentOf,
  editorOf,
  removeLayer
} from '#collab-tests/hosting/layers'
import { heldLayers } from '#collab/hosting/gate/held'
import type { StateVector } from '#collab/hosting/gate/knowledge'
import type * as Y from 'yjs'

const NOT_THEIRS = 'It changes something guests cannot change'
const document = () =>
  documentOf({
    second: ['CANVAS', 'root'],
    card: ['COMPONENT', 'page'],
    inst: ['INSTANCE', 'page', { componentId: 'card' }],
    fill: ['RECTANGLE', 'page', { sharedStyleType: 'FILL', internalOnly: true }]
  })
const override = (doc: Y.Doc, key: string, value: unknown) => {
  const layer = fields(doc, 'nodes', 'inst')
  if (!layer.has('instanceOverrides')) layer.set('instanceOverrides', mapOf({}))
  nested(layer, 'instanceOverrides').set(key, { defined: true, value })
}

describe('two people at once', () => {
  test('may each delete one of the last two pages', () => {
    const ydoc = document()
    const sam = editorOf(ydoc, undefined, 'sam')
    const late = sam.edit((doc) => removeLayer(doc, 'second'))
    removeLayer(ydoc, 'page')
    expect(sam.arrive(late)).toBeNull()
  })

  test('may not delete the last page once they have heard of the other', () => {
    const ydoc = document()
    const sam = editorOf(ydoc, undefined, 'sam')
    removeLayer(ydoc, 'page')
    sam.hear()
    heldLayers(ydoc).welcome('sam', sam.doc.clientID).learn(heldLayers(ydoc).snapshot())
    expect(sam.send((doc) => removeLayer(doc, 'second'))).toBe('It removes every page')
    // Nor both by themselves, one after the other.
    const kim = editorOf(document())
    expect(kim.send((doc) => removeLayer(doc, 'page'))).toBeNull()
    expect(kim.send((doc) => removeLayer(doc, 'second'))).toBe('It removes every page')
  })

  test('may each give an instance its first override', () => {
    const ydoc = document()
    const sam = editorOf(ydoc)
    const late = sam.edit((doc) => override(doc, '\u001fname', 'By Sam'))
    override(ydoc, '\u001fname', 'By Ann')
    expect(sam.arrive(late)).toBeNull()
  })

  test('may change the type of a variable and give it a value', () => {
    const ydoc = document()
    const variable = mapOf({ id: 'v', name: 'V', type: 'FLOAT', collectionId: 'c' })
    variable.set('valuesByMode', mapOf({ m: 1 }))
    part(ydoc, 'variables').set('v', variable)
    const setValue = (doc: Y.Doc, value: unknown) =>
      nested(fields(doc, 'variables', 'v'), 'valuesByMode').set('m', value)
    const sam = editorOf(ydoc, undefined, 'sam')
    const late = sam.edit((doc) => setValue(doc, 2))
    ydoc.transact(() => {
      fields(ydoc, 'variables', 'v').set('type', 'STRING')
      setValue(ydoc, 'x')
    })
    expect(sam.arrive(late)).toBeNull()
    // One who has heard is told apart.
    expect(editorOf(ydoc).send((doc) => setValue(doc, 3))).toBeString()
  })
})

describe('a style', () => {
  test('is not shown with its mark on, by the one who made it either', () => {
    const ydoc = document()
    const made = editorOf(ydoc, undefined, 'sam').send((doc) =>
      addLayer(doc, 'own', ['TEXT', 'page', { sharedStyleType: 'TEXT', internalOnly: true }])
    )
    expect(made).toBeNull()
    const shown = editorOf(ydoc, undefined, 'sam').send((doc) =>
      clearField(doc, 'own', 'internalOnly')
    )
    expect(shown).toBe(NOT_THEIRS)
    const plain = editorOf(ydoc, undefined, 'sam').send((doc) => {
      clearField(doc, 'own', 'internalOnly')
      clearField(doc, 'own', 'sharedStyleType')
    })
    expect(plain).toBeNull()
  })

  test("of someone else keeps its kind when a layer is put in its layer's place", () => {
    const sam = () => editorOf(document())
    const as = (sharedStyleType: string) => (doc: Y.Doc) =>
      addLayer(doc, 'fill', ['RECTANGLE', 'page', { sharedStyleType, internalOnly: true }])
    expect(sam().send(as('TEXT'))).toBe(NOT_THEIRS)
    expect(sam().send((doc) => addLayer(doc, 'fill', ['RECTANGLE', 'page']))).toBe(NOT_THEIRS)
    expect(sam().send(as('FILL'))).toBeNull()
  })
})

describe('what no override can say', () => {
  test.each(['type', 'childIds', 'parentId'])('is not written: %s', (field) => {
    const sam = () => editorOf(document())
    expect(sam().send((doc) => override(doc, `\u001f${field}`, 'x'))).toBeString()
    expect(sam().send((doc) => override(doc, `body\u001f${field}`, 'x'))).toBeString()
  })

  test('is not which component a nested instance shows, as people swap those', () => {
    const swap = (doc: Y.Doc) => override(doc, 'body\u001fcomponentId', 'card')
    expect(editorOf(document()).send(swap)).toBeNull()
  })
})

test('no name or key holds a character a file cannot', () => {
  const entry = (key: string, value: string) => (doc: Y.Doc) =>
    part(doc, 'documentEntries').set(
      JSON.stringify(['1', key]),
      mapOf({ pluginId: '1', key, values: [value] })
    )
  const changes: ((doc: Y.Doc) => void)[] = [
    (doc) => override(doc, 'a\0b\u001fname', 'x'),
    (doc) => override(doc, '\u001fna\0me', 'x'),
    (doc) => doc.getMap('meta').set('name', 'a\0b'),
    entry('k', 'a\0b'),
    entry('k\0', 'a')
  ]
  for (const change of changes) expect(editorOf(document()).send(change)).toBeString()
  expect(editorOf(document()).send(entry('k', 'a'))).toBeNull()
})

test('what someone knows of the document only grows', () => {
  const ydoc = document()
  const held = heldLayers(ydoc)
  const sam = editorOf(ydoc, undefined, 'sam')
  addLayer(ydoc, 'new', ['FRAME', 'page'])
  const showNew = (doc: Y.Doc) => addLayer(doc, 'odd', ['INSTANCE', 'page', { componentId: 'new' }])
  sam.hear()
  const update = sam.edit(showNew)
  expect(sam.judge(update).kind).toBe('taken')
  const person = held.welcome('sam', sam.doc.clientID)
  const nothing: StateVector = new Map()
  person.learn(held.snapshot())
  person.learn({ seen: nothing, moment: 0 })
  expect(sam.judge(update).kind).toBe('refused')
  // Whichever of a person's clients it is.
  expect(editorOf(ydoc, undefined, 'sam').send(showNew)).toBeString()
})
