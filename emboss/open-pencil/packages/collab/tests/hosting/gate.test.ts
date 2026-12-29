import { afterEach, describe, expect, test } from 'bun:test'

import { createBoards, firstPage, type Boards, type TestHost } from '#collab-tests/hosting/boards'
import {
  fields,
  guestOf,
  inFile,
  interactionInFile,
  interactions,
  mapOf,
  nested,
  part,
  shader,
  thread,
  unknownAction
} from '#collab-tests/hosting/edits'
import { pngOf } from '#collab-tests/hosting/pictures'
import * as Y from 'yjs'

import { computeImageHash } from '@open-pencil/scene-graph/images'

const OWN_THREAD = 'thread-sam'
const PICTURE = pngOf(3, 2)

let boards: Boards | null = null
afterEach(async () => {
  await boards?.close()
  boards = null
})

/** A hosted document with a layer, a picture, and Ann's comment in it, and Sam's copy of it. */
async function board() {
  boards = createBoards()
  const ann: TestHost = await boards.host()
  const box = ann.draw('Box')
  const link = ann.draw('Link', {
    interactions: [
      {
        id: 'i',
        trigger: { type: 'ON_CLICK' },
        actions: [{ type: 'URL', url: 'https://known.example/' }]
      }
    ]
  })
  await Promise.resolve()
  const { ydoc } = ann.room()
  part(ydoc, 'commentThreads').set('thread-ann', thread('thread-ann', 'Ann'))
  nested(fields(ydoc, 'commentThreads', 'thread-ann'), 'replies').set('r', {
    id: 'r',
    author: 'Ann',
    text: 'Mine',
    createdAt: ''
  })
  ydoc.getMap('images').set(computeImageHash(PICTURE), PICTURE)
  return {
    ann,
    ydoc,
    box: box.id,
    link: link.id,
    page: firstPage(ann.editor.graph),
    root: ann.editor.graph.rootId
  }
}
type Board = Awaited<ReturnType<typeof board>>

type Case = [what: string, change: (doc: Y.Doc, on: Board) => void]

const addLayer = (doc: Y.Doc, on: Board, id: string, extra: Record<string, unknown> = {}) => {
  const map = mapOf({ id, type: 'RECTANGLE', name: id, orderKey: 'a', page: on.page, ...extra })
  map.set('parents', mapOf({ [on.page]: 1 }))
  part(doc, 'nodes').set(id, map)
}

/** Gives a stroke one width point, sound but for `changes`, `count` times over. */
const widthPoint =
  (changes: object = {}, count = 1): Case[1] =>
  (doc, { box }) => {
    const point = { position: 0, ascent: 1, descent: 0.5, segmentId: 0, ...changes }
    fields(doc, 'nodes', box).set(
      'variableWidthPoints',
      Array.from({ length: count }, () => point)
    )
  }

const TAKEN: Case[] = [
  ['a stroke that changes width', widthPoint()],
  [
    'an action the app does not know, going where a copied one goes',
    (doc, { box }) =>
      fields(doc, 'nodes', box).set(
        'interactions',
        unknownAction({ type: 'ON_CLICK' }, 'https://known.example/')
      )
  ],
  [
    'what a file held that the app does not know',
    (doc, { box }) =>
      fields(doc, 'nodes', box).set(
        'source',
        inFile({
          rawNodeFields: {
            note: 'Note: see https://a.example',
            hyperlink: { url: 'https://a.example' },
            prototypeInteractions: [interactionInFile('ON_CLICK', 'https://known.example/')]
          },
          symbolOverrides: [{ guidPath: { guids: [] }, name: 'Box' }]
        })
      )
  ],
  ['a changed name', (doc, { box }) => fields(doc, 'nodes', box).set('name', 'Crate')],
  ['a field put back to its default', (doc, { box }) => fields(doc, 'nodes', box).delete('name')],
  ['a new layer', (doc, on) => addLayer(doc, on, 'n1')],
  ['a removed layer', (doc, { box }) => part(doc, 'nodes').delete(box)],
  [
    'a value set twice at once',
    (doc, { box }) => {
      fields(doc, 'nodes', box).set('x', 5)
      fields(doc, 'nodes', box).set('x', 6)
    }
  ],
  [
    'a move to another parent',
    (doc, { box, link }) => nested(fields(doc, 'nodes', box), 'parents').set(link, 9)
  ],
  [
    'a link to a page that a copied layer had',
    (doc, on) =>
      addLayer(doc, on, 'n1', { interactions: interactions('ON_CLICK', 'https://known.example/') })
  ],
  [
    'a comment of their own',
    (doc) => part(doc, 'commentThreads').set(OWN_THREAD, thread(OWN_THREAD, 'Sam'))
  ],
  [
    'a reply of their own to another comment',
    (doc) =>
      nested(fields(doc, 'commentThreads', 'thread-ann'), 'replies').set('s', {
        id: 's',
        author: 'Sam',
        text: 'Yes',
        createdAt: ''
      })
  ],
  [
    'resolving and moving a comment of someone else',
    (doc) => {
      fields(doc, 'commentThreads', 'thread-ann').set('resolved', true)
      fields(doc, 'commentThreads', 'thread-ann').set('x', 4)
    }
  ],
  [
    'a new picture',
    (doc) => {
      const bytes = pngOf(9, 9)
      doc.getMap('images').set(computeImageHash(bytes), bytes)
    }
  ],
  [
    'a picture the board has',
    (doc) => doc.getMap('images').set(computeImageHash(PICTURE), PICTURE)
  ],
  ['a new name for the document', (doc) => doc.getMap('meta').set('name', 'Launch 2')],
  ['a count of their own edits', (doc) => doc.getMap('edits').set(String(doc.clientID), 3)],
  [
    'text in a spec',
    (doc, { box }) => {
      const source = new Y.Text()
      fields(doc, 'nodes', box).set('specSource', source)
      source.insert(0, '# Hello')
      source.delete(0, 2)
    }
  ],
  [
    'a harmless link in text',
    (doc, { box }) =>
      fields(doc, 'nodes', box).set('styleRuns', [
        { start: 0, length: 1, style: { hyperlink: { type: 'URL', value: 'https://a.example' } } },
        { start: 1, length: 1, style: { hyperlink: { type: 'URL', value: 'a.example/page' } } }
      ])
  ]
]

const REFUSED: Case[] = [
  ['an unknown part of the document', (doc) => doc.getMap('other').set('a', 1)],
  ['a list in place of a map', (doc) => doc.getArray('nodes2').push([1])],
  ['an unknown type of variable', (doc) => part(doc, 'variables').set('v', mapOf({ type: 'FOO' }))],
  ['a count of what was saved', (doc) => doc.getMap('saved').set('1', 1)],
  [
    'a library',
    (doc) => part(doc, 'libraries').set('l', mapOf({ libraryId: 'https://x.example' }))
  ],
  [
    'an address for a picture',
    (doc) => doc.getMap('imageRefs').set('a', 'https://x.example/a.png')
  ],
  ['edits counted for someone else', (doc) => doc.getMap('edits').set('1', 5)],
  ['another root', (doc) => doc.getMap('meta').set('root', 'mine')],
  ['another tree format', (doc) => doc.getMap('meta').set('treeFormat', 1)],
  ['a clock without room for the next move', (doc) => doc.getMap('meta').set('clock', 2 ** 53 - 1)],
  ['removing the name of the document', (doc) => doc.getMap('meta').delete('name')],
  ['removing the root', (doc, { root }) => part(doc, 'nodes').delete(root)],
  ['replacing the root', (doc, { root }) => part(doc, 'nodes').set(root, mapOf({ id: root }))],
  ['removing the last page', (doc, { page }) => part(doc, 'nodes').delete(page)],
  [
    'moving a page into a layer',
    (doc, { page, box }) => nested(fields(doc, 'nodes', page), 'parents').set(box, 9)
  ],
  [
    'moving the root',
    (doc, { page, root }) => nested(fields(doc, 'nodes', root), 'parents').set(page, 9)
  ],
  [
    'a layer beside the pages',
    (doc, { box, root }) => nested(fields(doc, 'nodes', box), 'parents').set(root, 9)
  ],
  ['a layer without a type', (doc) => part(doc, 'nodes').set('n1', mapOf({ id: 'n1' }))],
  ['a layer under another ID', (doc, { box }) => fields(doc, 'nodes', box).set('id', 'other')],
  ['a page turned into a layer', (doc, { page }) => fields(doc, 'nodes', page).set('type', 'TEXT')],
  ['a field no layer has', (doc, { box }) => fields(doc, 'nodes', box).set('onload', 'x')],
  ['a parent as a field', (doc, { box }) => fields(doc, 'nodes', box).set('parentId', 'x')],
  ['a map as a field', (doc, { box }) => fields(doc, 'nodes', box).set('fills', new Y.Map())],
  ['a list as a field', (doc, { box }) => fields(doc, 'nodes', box).set('fills', new Y.Array())],
  ['text for a number', (doc, { box }) => fields(doc, 'nodes', box).set('x', '5')],
  ['a number that is none', (doc, { box }) => fields(doc, 'nodes', box).set('x', Number.NaN)],
  ['an endless number', (doc, { box }) => fields(doc, 'nodes', box).set('width', Infinity)],
  ['a fill that is none', (doc, { box }) => fields(doc, 'nodes', box).set('fills', [null])],
  [
    'a star with a billion points',
    (doc, { box }) => fields(doc, 'nodes', box).set('pointCount', 1e9)
  ],
  [
    'a shape whose lines join missing points',
    (doc, { box }) =>
      fields(doc, 'nodes', box).set('vectorNetwork', {
        vertices: [],
        segments: [{ start: 0, end: 7, tangentStart: { x: 0, y: 0 }, tangentEnd: { x: 0, y: 0 } }],
        regions: []
      })
  ],
  ['a stroke wider than any', widthPoint({ ascent: 1e9 })],
  ['a stroke of a width that is no number', widthPoint({ ascent: Number.NaN })],
  ['a stroke of negative width', widthPoint({ ascent: -1 })],
  ['a width beyond the end of a path', widthPoint({ position: 2 })],
  ['a width on half a segment', widthPoint({ segmentId: 0.5 })],
  ['more widths than any stroke has', widthPoint({}, 1001)],
  [
    'a dangerous key deep in a value',
    (doc, { box }) =>
      fields(doc, 'nodes', box).set('source', { fig: { constructor: { prototype: 1 } } })
  ],
  [
    'an object with another prototype',
    (doc, { box }) =>
      fields(doc, 'nodes', box).set('source', JSON.parse('{"fig":{"__proto__":{"polluted":true}}}'))
  ],
  [
    'a page opened through an override',
    (doc, { box }) =>
      fields(doc, 'nodes', box).set(
        'instanceOverrides',
        mapOf({
          '\u001finteractions': {
            defined: true,
            value: interactions('ON_CLICK', 'https://x.example')
          }
        })
      )
  ],
  [
    'a page opened by a timer',
    (doc, { box }) =>
      fields(doc, 'nodes', box).set(
        'interactions',
        interactions('AFTER_TIMEOUT', 'https://x.example')
      )
  ],
  [
    'a known page opened by itself',
    (doc, { box }) =>
      fields(doc, 'nodes', box).set(
        'interactions',
        interactions('AFTER_TIMEOUT', 'https://known.example/')
      )
  ],
  [
    'a page opened by an action the app does not know',
    (doc, { box }) =>
      fields(doc, 'nodes', box).set(
        'interactions',
        unknownAction({ type: 'AFTER_TIMEOUT', delay: 0 }, 'https://x.example')
      )
  ],
  [
    'a known page opened by a timer that a file only knows',
    (doc, { box }) =>
      fields(doc, 'nodes', box).set('interactions', [
        {
          id: 'x',
          trigger: { type: 'OTHER', kind: 'AFTER_TIMEOUT' },
          actions: [{ type: 'URL', url: 'https://known.example/' }]
        }
      ])
  ],
  [
    'a page opened by what a file held',
    (doc, { box }) =>
      fields(doc, 'nodes', box).set(
        'source',
        inFile({
          rawNodeFields: {
            prototypeInteractions: [interactionInFile('AFTER_TIMEOUT', 'https://known.example/')]
          }
        })
      )
  ],
  [
    'a page opened by an override a file held',
    (doc, { box }) =>
      fields(doc, 'nodes', box).set(
        'source',
        inFile({
          symbolOverrides: [
            { prototypeInteractions: [interactionInFile('ON_CLICK', 'https://x.example')] }
          ]
        })
      )
  ],
  [
    'a shader a file held',
    (doc, { box }) =>
      fields(doc, 'nodes', box).set(
        'source',
        inFile({
          rawNodeFields: {
            pluginData: shader('https://x.example/a.png').map(({ pluginId, ...entry }) => ({
              pluginID: pluginId,
              ...entry
            }))
          }
        })
      )
  ],
  [
    'a link a file held that opens a file',
    (doc, { box }) =>
      fields(doc, 'nodes', box).set(
        'source',
        inFile({ rawNodeFields: { hyperlink: { url: 'file:///c:/x' } } })
      )
  ],
  [
    'a shader that loads a picture',
    (doc, { box }) => fields(doc, 'nodes', box).set('pluginData', shader('https://x.example/a.png'))
  ],
  [
    'a shader that loads a picture without a scheme',
    (doc, { box }) => fields(doc, 'nodes', box).set('pluginData', shader(' //x.example/a.png'))
  ],
  [
    'a link that runs a script',
    (doc, { box }) =>
      fields(doc, 'nodes', box).set('styleRuns', [
        {
          start: 0,
          length: 1,
          style: { hyperlink: { type: 'URL', value: ' java\nscript:alert(1)' } }
        }
      ])
  ],
  [
    'a component link that opens a file',
    (doc, { box }) => fields(doc, 'nodes', box).set('symbolLinks', [{ uri: 'file:///c:/x' }])
  ],
  [
    'libraries turned on through the data of the document',
    (doc) =>
      part(doc, 'documentEntries').set(
        '["open-pencil","enabledLibraries"]',
        mapOf({ pluginId: 'open-pencil', key: 'enabledLibraries', values: ['[]'] })
      )
  ],
  [
    'data under another name than its own',
    (doc) =>
      part(doc, 'documentEntries').set(
        '["other","a"]',
        mapOf({ pluginId: 'open-pencil', key: 'enabledLibraries', values: ['[]'] })
      )
  ],
  [
    'another picture under a known name',
    (doc) => doc.getMap('images').set(computeImageHash(PICTURE), new Uint8Array([6]))
  ],
  ['removing a picture', (doc) => doc.getMap('images').delete(computeImageHash(PICTURE))],
  ['a letter under a wrong name', (doc) => doc.getMap('glyphs').set('00', new Uint8Array([6]))],
  [
    'a comment in the name of someone else',
    (doc) => part(doc, 'commentThreads').set('t', thread('t', 'Ann'))
  ],
  [
    'a comment that names nobody',
    (doc) => part(doc, 'commentThreads').set('t', mapOf({ id: 't', text: 'x' }))
  ],
  [
    'other words in a comment of someone else',
    (doc) => fields(doc, 'commentThreads', 'thread-ann').set('text', 'x')
  ],
  [
    'a comment of someone else taken over',
    (doc) => fields(doc, 'commentThreads', 'thread-ann').set('author', 'Sam')
  ],
  [
    'deleting a comment of someone else',
    (doc) => fields(doc, 'commentThreads', 'thread-ann').set('deleted', true)
  ],
  ['removing a comment of someone else', (doc) => part(doc, 'commentThreads').delete('thread-ann')],
  [
    'replacing a comment of someone else',
    (doc) => part(doc, 'commentThreads').set('thread-ann', thread('thread-ann', 'Sam'))
  ],
  [
    'a reply in the name of someone else',
    (doc) =>
      nested(fields(doc, 'commentThreads', 'thread-ann'), 'replies').set('s', {
        id: 's',
        author: 'Ann',
        text: 'No',
        createdAt: ''
      })
  ],
  [
    'removing a reply of someone else',
    (doc) => nested(fields(doc, 'commentThreads', 'thread-ann'), 'replies').delete('r')
  ],
  [
    'another color space than there is',
    (doc) => doc.getMap('documentSettings').set('colorSpace', 'x')
  ],
  [
    'formatting in a spec',
    (doc, { box }) => {
      const source = new Y.Text()
      fields(doc, 'nodes', box).set('specSource', source)
      source.insertEmbed(0, { image: 'https://x.example' })
    }
  ]
]

describe('the edits of a guest', () => {
  test.each(TAKEN)('may hold %s', async (_what, change) => {
    const on = await board()
    const sam = guestOf(on.ydoc)
    const verdict = sam.judge(sam.edit((doc) => change(doc, on)))
    expect(verdict).toMatchObject({ kind: 'taken' })
    if (verdict.kind === 'taken') Y.applyUpdateV2(on.ydoc, verdict.update)
    expect(on.ydoc.store.pendingStructs).toBeNull()
    expect(Y.encodeStateVector(on.ydoc)).toEqual(Y.encodeStateVector(sam.doc))
    for (const name of ['nodes', 'commentThreads', 'images', 'meta']) {
      expect(on.ydoc.getMap(name).toJSON()).toEqual(sam.doc.getMap(name).toJSON())
    }
  })

  test.each(REFUSED)('may not hold %s', async (_what, change) => {
    const on = await board()
    const sam = guestOf(on.ydoc)
    const before = Y.encodeStateAsUpdateV2(on.ydoc)
    expect(sam.judge(sam.edit((doc) => change(doc, on)))).toMatchObject({ kind: 'refused' })
    expect(Y.encodeStateAsUpdateV2(on.ydoc)).toEqual(before)
  })
})

describe('the history of a guest', () => {
  test('belongs to nobody else', async () => {
    const { ydoc, box } = await board()
    const sam = guestOf(ydoc)
    const kim = guestOf(ydoc)
    const update = kim.edit((doc) => fields(doc, 'nodes', box).set('name', 'Kim'))
    expect(sam.judge(update)).toMatchObject({ kind: 'refused' })
    const both = Y.mergeUpdatesV2([
      update,
      sam.edit((doc) => fields(doc, 'nodes', box).set('name', 'Sam'))
    ])
    expect(sam.judge(both)).toMatchObject({ kind: 'refused' })
  })

  test('counts once, whatever comes with it again', async () => {
    const { ydoc, box, link } = await board()
    const sam = guestOf(ydoc)
    const first = sam.edit((doc) => fields(doc, 'nodes', box).set('name', 'One'))
    const second = sam.edit((doc) => fields(doc, 'nodes', link).set('name', 'Two'))
    expect(sam.judge(second)).toEqual({ kind: 'early' })
    expect(sam.judge(first)).toMatchObject({ kind: 'taken' })
    Y.applyUpdateV2(ydoc, first)
    expect(sam.judge(first)).toEqual({ kind: 'unchanged' })
  })

  test('cannot be told differently afterwards', async () => {
    const { ydoc, box } = await board()
    const sam = guestOf(ydoc)
    const base = Y.encodeStateAsUpdateV2(ydoc)
    const told = sam.edit((doc) => fields(doc, 'nodes', box).set('name', 'Told'))
    Y.applyUpdateV2(ydoc, told)

    const other = new Y.Doc()
    other.clientID = sam.doc.clientID
    Y.applyUpdateV2(other, base)
    const since = Y.encodeStateVector(other)
    fields(other, 'nodes', box).set('name', 'Forged')
    fields(other, 'nodes', box).set('x', 77)
    const verdict = sam.judge(Y.encodeStateAsUpdateV2(other, since))
    expect(verdict).toMatchObject({ kind: 'taken' })
    if (verdict.kind !== 'taken') return
    // Only what is new is passed on: someone who has not heard the rest yet asks the host for it.
    const passedOn = JSON.stringify(Y.decodeUpdateV2(verdict.update).structs)
    expect(passedOn).not.toContain('Forged')
    expect(passedOn).toContain('77')
  })

  test('takes over a value only by following on it', async () => {
    const { ydoc, box } = await board()
    const early = guestOf(ydoc)
    fields(ydoc, 'nodes', box).set('type', 'ELLIPSE')
    const update = early.edit((doc) => fields(doc, 'nodes', box).set('type', 'STAR'))
    // The app of an honest guest who had not seen the change yet sends just this.
    expect(early.judge(update)).toMatchObject({ kind: 'taken' })
  })

  test('cannot clear a value by setting and removing one over it', async () => {
    const { ydoc, box } = await board()
    const sam = guestOf(ydoc)
    const update = sam.edit((doc) => {
      fields(doc, 'nodes', box).set('type', 'STAR')
      fields(doc, 'nodes', box).delete('type')
    })
    expect(sam.judge(update)).toMatchObject({ kind: 'refused' })
  })

  test('may go into what the host removed meanwhile', async () => {
    const { ydoc, box } = await board()
    const sam = guestOf(ydoc)
    const update = sam.edit((doc) => fields(doc, 'nodes', box).set('name', 'Late'))
    part(ydoc, 'nodes').delete(box)
    const verdict = sam.judge(update)
    expect(verdict).toMatchObject({ kind: 'taken' })
    if (verdict.kind === 'taken') Y.applyUpdateV2(ydoc, verdict.update)
    expect(part(ydoc, 'nodes').has(box)).toBe(false)
    expect(ydoc.store.pendingStructs).toBeNull()
  })

  test('may be a whole session made offline', async () => {
    const on = await board()
    const sam = guestOf(on.ydoc)
    const since = Y.encodeStateVector(on.ydoc)
    for (let turn = 0; turn < 40; turn++) {
      sam.edit((doc) => {
        addLayer(doc, on, `n${turn % 7}`)
        fields(doc, 'nodes', on.box).set('x', turn)
        if (turn % 5 === 0) part(doc, 'nodes').delete(`n${turn % 7}`)
      })
    }
    fields(on.ydoc, 'nodes', on.box).set('x', 1000)
    part(on.ydoc, 'nodes').delete(on.link)
    const verdict = sam.judge(Y.encodeStateAsUpdateV2(sam.doc, since))
    expect(verdict).toMatchObject({ kind: 'taken' })
    if (verdict.kind === 'taken') Y.applyUpdateV2(on.ydoc, verdict.update)
    Y.applyUpdateV2(sam.doc, Y.encodeStateAsUpdateV2(on.ydoc))
    expect(on.ydoc.getMap('nodes').toJSON()).toEqual(sam.doc.getMap('nodes').toJSON())
  })
})

describe('an update that is none', () => {
  test('is refused, however it is broken', async () => {
    const { ydoc, box } = await board()
    const sam = guestOf(ydoc)
    const update = sam.edit((doc) => fields(doc, 'nodes', box).set('name', 'A longer name'))
    const before = Y.encodeStateAsUpdateV2(ydoc)
    for (let length = 0; length < update.length; length++) {
      expect(['refused', 'unchanged']).toContain(sam.judge(update.slice(0, length)).kind)
    }
    let taken = 0
    for (let at = 0; at < update.length; at++) {
      for (const flip of [1, 0x80, 0xff]) {
        const broken = update.slice()
        broken[at] ^= flip
        const verdict = sam.judge(broken)
        if (verdict.kind !== 'taken') continue
        // One that still reads as an edit has to be one the document takes as it is.
        taken++
        const copy = new Y.Doc()
        Y.applyUpdateV2(copy, before)
        Y.applyUpdateV2(copy, verdict.update)
        expect(copy.store.pendingStructs).toBeNull()
        expect(copy.store.pendingDs).toBeNull()
      }
    }
    expect(taken).toBeLessThan(update.length)
    expect(Y.encodeStateAsUpdateV2(ydoc)).toEqual(before)
  })
})
