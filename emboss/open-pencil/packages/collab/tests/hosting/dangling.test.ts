import { describe, expect, test } from 'bun:test'

import { inFile, mapOf, part } from '#collab-tests/hosting/edits'
import { addLayer, documentOf, editorOf, removeLayer, setField } from '#collab-tests/hosting/layers'
import type * as Y from 'yjs'

const guid = (localID: number) => ({ sessionID: 1, localID })
const ODD = guid(999)
const copyOf = (property: object, keptBy = 'small') => ({
  componentPropDefs: [{ id: guid(50), parentPropDefId: property, keptBy }]
})
const override = (record: object, extra: object) => ({ guidPath: { guids: [record] }, ...extra })
const read = (localID: number, fig: Record<string, unknown> = {}) => ({
  source: { ...inFile(fig), id: `1:${localID}` }
})
const SIZE = { id: '1:20', name: 'Size', type: 'TEXT', defaultValue: '' }

/** A set and a card as read from a file, whose variant keeps a copy of the set's property. */
const document = () =>
  documentOf({
    set: ['COMPONENT_SET', 'page', { componentPropertyDefinitions: [SIZE], ...read(1) }],
    small: ['COMPONENT', 'set', read(2, { rawNodeFields: copyOf(guid(20)) })],
    card: ['COMPONENT', 'page', read(3)],
    body: ['RECTANGLE', 'card', read(4)],
    icon: ['INSTANCE', 'card', { componentId: 'small', ...read(5) }],
    inst: ['INSTANCE', 'page', { componentId: 'card', ...read(6) }],
    box: ['RECTANGLE', 'page', read(7)]
  })

const keeps = (id: string, localID: number, fig: Record<string, unknown>) => (doc: Y.Doc) =>
  setField(doc, id, 'source', read(localID, fig).source)

const DANGLING: [what: string, fig: Record<string, unknown>][] = [
  ['a copy of a property nothing has', { rawNodeFields: copyOf(ODD) }],
  ['a copy of a property without a name', { rawNodeFields: copyOf({ odd: true }) }],
  [
    'another component for a layer that is no instance',
    { symbolOverrides: [override(guid(4), { overriddenSymbolID: ODD })] }
  ],
  [
    'what an instance shows, among the raw fields',
    { rawNodeFields: { symbolData: { symbolID: ODD } } }
  ],
  ['the mark of what is in a slot', { rawNodeFields: { isSlotContent: true } }],
  ['a type among the raw fields', { rawNodeFields: { type: 'SYMBOL' } }],
  ['an ID among the raw fields', { rawNodeFields: { guid: ODD } }]
]

describe('data of a file that points at nothing', () => {
  test.each(DANGLING)('may not be %s', (_what, fig) => {
    expect(editorOf(document()).send(keeps('inst', 6, fig))).toBeString()
    const added = (doc: Y.Doc) =>
      addLayer(doc, 'new', ['INSTANCE', 'page', { componentId: 'card', ...read(9, fig) }])
    expect(editorOf(document()).send(added)).toBeString()
    const overriding = (doc: Y.Doc) => {
      addLayer(doc, 'new', ['INSTANCE', 'page', { componentId: 'card' }])
      const layer = part(doc, 'nodes').get('new')
      const { source } = read(9, fig)
      layer?.set(
        'instanceOverrides',
        mapOf({ 'icon\u001fsource': { defined: true, value: source } })
      )
    }
    expect(editorOf(document()).send(overriding)).toBeString()
  })

  test.each(DANGLING)('may be %s where a layer it was copied from has it', (_what, fig) => {
    const ydoc = document()
    keeps('inst', 6, fig)(ydoc)
    const sam = editorOf(ydoc)
    const copy = (doc: Y.Doc) =>
      addLayer(doc, 'copy', ['INSTANCE', 'page', { componentId: 'card', ...read(6, fig) }])
    expect(sam.send(copy)).toBeNull()
    expect(sam.send(keeps('inst', 6, { ...fig, uniformScaleFactor: 2 }))).toBeNull()
  })
})

describe('data of a file that points at something', () => {
  test('may be a copy of a property the document has', () => {
    const copy = (doc: Y.Doc) => {
      const props = read(2, { rawNodeFields: copyOf(guid(20)) })
      addLayer(doc, 'small-2', ['COMPONENT', 'set', props])
    }
    expect(editorOf(document()).send(copy)).toBeNull()
  })

  test('may be a copy of a property that comes along', () => {
    const paste = (doc: Y.Doc) => {
      const own = { ...SIZE, id: '1:30' }
      addLayer(doc, 'large', [
        'COMPONENT',
        'new-set',
        read(31, { rawNodeFields: copyOf(guid(30)) })
      ])
      addLayer(doc, 'new-set', ['COMPONENT_SET', 'page', { componentPropertyDefinitions: [own] }])
    }
    expect(editorOf(document()).send(paste)).toBeNull()
  })

  test('may name a property that another person removes at the same time', () => {
    const ydoc = document()
    const sam = editorOf(ydoc)
    const late = sam.edit((doc) => {
      const props = read(2, { rawNodeFields: copyOf(guid(20)) })
      addLayer(doc, 'small-2', ['COMPONENT', 'page', props])
    })
    ydoc.transact(() => {
      removeLayer(ydoc, 'set')
      removeLayer(ydoc, 'small')
    })
    expect(sam.arrive(late)).toBeNull()
  })

  test('may show another component in an instance, or in what is gone', () => {
    for (const record of [guid(5), guid(777)]) {
      const symbolOverrides = [override(record, { overriddenSymbolID: guid(2) })]
      expect(editorOf(document()).send(keeps('inst', 6, { symbolOverrides }))).toBeNull()
    }
    const text = { symbolOverrides: [override(guid(4), { textData: { characters: 'Hi' } })] }
    expect(editorOf(document()).send(keeps('inst', 6, text))).toBeNull()
  })
  test('may not show another component in a drawn layer that is no instance', () => {
    const ydoc = document()
    addLayer(ydoc, '1:60', ['RECTANGLE', 'card'])
    const symbolOverrides = [override(guid(60), { overriddenSymbolID: guid(2) })]
    expect(editorOf(ydoc).send(keeps('inst', 6, { symbolOverrides }))).toBeString()
  })
})
