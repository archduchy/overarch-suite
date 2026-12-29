import { afterEach, describe, expect, test } from 'bun:test'

import {
  createBoards,
  layer,
  settle,
  TEST_FILE,
  until,
  type Boards
} from '#collab-tests/hosting/boards'
import { inFile } from '#collab-tests/hosting/edits'
import { addLayer, documentOf, editorOf } from '#collab-tests/hosting/layers'
import type { PeerLink } from '#collab/hosting/connection'
import { createGuestEditLimits } from '#collab/hosting/index'
import { openLinkSession } from '#collab/hosting/wire/session'

import type { SceneNode } from '@open-pencil/scene-graph'

let boards: Boards | null = null
afterEach(async () => {
  await boards?.close()
  boards = null
})

describe("a guest's app", () => {
  /** Ann's board and Sam on it, whose app keeps to what the host takes. */
  async function board() {
    boards = createBoards()
    const ann = await boards.host()
    ann.draw('Box')
    const file = TEST_FILE
    const limits = createGuestEditLimits({ author: () => 'Sam', file, onHeldBack: () => undefined })
    const sam = await boards.join(ann, 'Sam', {}, limits)
    await until(() => sam.has('Box'), 'the layer')
    return { ann, sam }
  }

  test('leaves out data of a file that points at nothing, and the layer arrives', async () => {
    const { ann, sam } = await board()
    const nothing = { sessionID: 7, localID: 7 }
    const source = inFile({
      rawNodeFields: {
        a: 1,
        isSlotContent: true,
        symbolData: { symbolID: nothing },
        componentPropDefs: [{ id: nothing, parentPropDefId: nothing }]
      },
      layout: { stackSpacing: 4, stackCounterSpacing: Number.NaN }
    }) as SceneNode['source']
    sam.draw('Pasted', { source })
    await until(() => ann.has('Pasted'), 'the layer')
    await settle()
    const fig: Record<string, unknown> = { ...layer(ann.editor, 'Pasted')?.source.fig }
    expect(fig.rawNodeFields).toEqual({ a: 1, componentPropDefs: [] })
    expect(fig.layout).toEqual({ stackSpacing: 4 })
    expect(sam.reloads).toEqual([])
  })

  test('drops a value of the wrong shape, and what is right beside it stays', async () => {
    const { ann, sam } = await board()
    const right = { start: 0, length: 1, style: { fontWeight: 700 } }
    const wrong = { start: 1, length: 1, style: { fontStyle: 5 } }
    sam.draw('Text', {
      styleRuns: [right, wrong] as SceneNode['styleRuns'],
      measurements: [{ id: 'odd' }] as SceneNode['measurements'],
      sharedStyleType: 'ODD' as SceneNode['sharedStyleType'],
      internalOnly: true
    })
    await until(() => ann.has('Text'), 'the layer')
    await settle()
    const text = layer(ann.editor, 'Text')
    expect(text?.styleRuns).toEqual([right] as SceneNode['styleRuns'])
    expect(text?.measurements).toEqual([])
    expect(text?.sharedStyleType).toBeNull()
    expect(text?.internalOnly).toBe(false)
    expect(sam.reloads).toEqual([])
  })

  test('leaves out overrides nobody reads, and characters no file can hold', async () => {
    const { ann, sam } = await board()
    const overrides = {
      type: 'FRAME',
      parentId: 'x',
      childIds: ['x'],
      'na\0me': 'A\0',
      opacity: 0.5
    }
    sam.draw('Odd', {
      instanceOverrides: {
        self: new Map(Object.entries({ type: 'FRAME', name: 'Mine' })),
        layers: new Map([['bo\0dy', new Map<string, unknown>(Object.entries(overrides))]])
      }
    })
    await until(() => ann.has('Odd'), 'the layer')
    await settle()
    const kept = layer(ann.editor, 'Odd')?.instanceOverrides
    expect(kept?.self).toEqual(new Map([['name', 'Mine']]))
    expect([...(kept?.layers ?? [])]).toEqual([
      ['bo\uFFFDdy', new Map(Object.entries({ 'na\uFFFDme': 'A\uFFFD', opacity: 0.5 }))]
    ])
    expect(sam.reloads).toEqual([])
  })

  test('undoes no component that someone else made of its frame, and the rest arrives', async () => {
    const { ann, sam } = await board()
    const frame = sam.draw('Frame', { type: 'FRAME' })
    await until(() => ann.has('Frame'), 'the frame')
    ann.editor.graph.updateNode(frame.id, { type: 'COMPONENT' })
    const typeAt = (one: typeof ann | typeof sam) => layer(one.editor, 'Frame')?.type
    await until(() => typeAt(sam) === 'COMPONENT', 'the component')
    sam.editor.graph.updateNode(frame.id, { type: 'GROUP', opacity: 0.5 })
    await until(() => layer(ann.editor, 'Frame')?.opacity === 0.5, 'the rest of the step')
    expect([typeAt(ann), typeAt(sam)]).toEqual(['COMPONENT', 'COMPONENT'])
    // Its own component it may take back.
    const own = sam.draw('Own', { type: 'FRAME' })
    sam.editor.graph.updateNode(own.id, { type: 'COMPONENT' })
    await until(() => layer(ann.editor, 'Own')?.type === 'COMPONENT', 'its own component')
    sam.editor.graph.updateNode(own.id, { type: 'FRAME' })
    await until(() => layer(ann.editor, 'Own')?.type === 'FRAME', 'the undo')
    expect(sam.reloads).toEqual([])
  })

  test.each([
    ['its board loaded anew', true],
    ['it opened the board anew', false]
  ])('undoes a component it made itself before %s', async (_, holdsDocument) => {
    const { ann, sam } = await board()
    const own = sam.draw('Own', { type: 'FRAME' })
    const theirs = sam.draw('Theirs', { type: 'FRAME' })
    sam.editor.graph.updateNode(own.id, { type: 'COMPONENT' })
    const typeAt = (one: typeof ann | typeof sam, name: string) => layer(one.editor, name)?.type
    await until(() => typeAt(ann, 'Own') === 'COMPONENT', 'the component')
    ann.editor.graph.updateNode(theirs.id, { type: 'COMPONENT' })
    await until(() => typeAt(sam, 'Theirs') === 'COMPONENT', 'the component of someone else')
    const before = sam.room().ydoc.clientID
    sam.reopen(holdsDocument)
    await until(() => sam.room().ydoc.getMap('nodes').has(own.id), 'the document')
    expect(sam.room().ydoc.clientID).not.toBe(before)
    sam.editor.graph.updateNode(own.id, { type: 'FRAME' })
    await until(() => typeAt(ann, 'Own') === 'FRAME', 'the undo')
    if (holdsDocument) {
      sam.editor.graph.updateNode(theirs.id, { type: 'FRAME', opacity: 0.5 })
      await until(() => layer(ann.editor, 'Theirs')?.opacity === 0.5, 'the rest of the step')
      expect(typeAt(ann, 'Theirs')).toBe('COMPONENT')
    }
    expect(sam.reloads).toEqual([])
  })
})

test('a message that could not be handled does not hold up those after it', async () => {
  let receive: (chunk: Uint8Array) => void = () => undefined
  const link: PeerLink = {
    send: () => undefined,
    waiting: () => 0,
    onDrain: () => undefined,
    onMessage: (handler) => (receive = handler),
    onClose: () => undefined,
    media: null,
    close: () => undefined
  }
  const got: number[] = []
  const session = openLinkSession({
    link,
    silentMs: 5000,
    maxMessageBytes: 100,
    onMessage([first]) {
      // The next one arrives while this one is still being read.
      if (first === 1) {
        receive(whole(2))
        throw new Error('A fault in what reads it')
      }
      got.push(first)
    },
    onEnd: () => undefined
  })
  const sent: Uint8Array[] = []
  const other = openLinkSession({
    link: { ...link, send: (chunk) => sent.push(chunk), onMessage: () => undefined },
    silentMs: 5000,
    maxMessageBytes: 100,
    onMessage: () => undefined,
    onEnd: () => undefined
  })
  function whole(value: number) {
    other.send(new Uint8Array([value]))
    return sent.at(-1) ?? new Uint8Array()
  }
  expect(() => receive(whole(1))).toThrow('A fault')
  await until(() => got.length === 1, 'the second message')
  expect(got).toEqual([2])
  session.close()
  other.close()
})

test('an edit of 200 layers is judged in a moment on a large board', () => {
  const ydoc = documentOf({ card: ['COMPONENT', 'page'] })
  ydoc.transact(() => {
    for (let index = 0; index < 5000; index++) {
      const isInstance = index % 5 === 0
      const extra = isInstance ? { componentId: 'card' } : {}
      addLayer(ydoc, `held-${index}`, [isInstance ? 'INSTANCE' : 'FRAME', 'page', extra])
    }
  })
  const sam = editorOf(ydoc)
  sam.send((doc) => addLayer(doc, 'first', ['FRAME', 'page']))
  const edit = sam.edit((doc) => {
    for (let index = 0; index < 100; index++) {
      addLayer(doc, `new-${index}`, ['INSTANCE', 'page', { componentId: 'card' }])
    }
    for (let index = 0; index < 100; index++) addLayer(doc, `in-${index}`, ['FRAME', 'card'])
  })
  const started = performance.now()
  expect(sam.judge(edit).kind).toBe('taken')
  expect(performance.now() - started).toBeLessThan(500)
})
