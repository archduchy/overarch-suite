import { afterEach, describe, expect, test } from 'bun:test'

import {
  createBoards,
  layer,
  settle,
  TEST_FILE,
  UNKNOWN_VALUE,
  until,
  type Boards
} from '#collab-tests/hosting/boards'
import { fields, guestOf, inFile, mapOf, nested, part } from '#collab-tests/hosting/edits'
import { createGuestEditLimits } from '#collab/hosting/index'
import * as Y from 'yjs'

import type { SceneNode, VariableValue } from '@open-pencil/scene-graph'

let boards: Boards | null = null
afterEach(async () => {
  await boards?.close()
  boards = null
})

const BLACK = { r: 0, g: 0, b: 0, a: 1 }
const formula = (type: string) => ({ expression: 'FORMULA', type, value: 5 })
const kept = (value: unknown) => ({
  expression: 'UNSUPPORTED',
  function: 'X',
  value,
  references: [],
  modes: []
})

const BYTES = new Uint8Array([0])
const picture = (hash: unknown, field = 'imageHash') => ({
  type: 'IMAGE',
  color: BLACK,
  opacity: 1,
  visible: true,
  [field]: hash
})
const shape = (fills: unknown) => ({
  vertices: [
    { x: 0, y: 0 },
    { x: 9, y: 0 }
  ],
  segments: [{ start: 0, end: 1, tangentStart: { x: 0, y: 0 }, tangentEnd: { x: 0, y: 0 } }],
  regions: [{ windingRule: 'NONZERO', loops: [[0]], fills }]
})
const track = (value: unknown, easing: unknown = { easing: 'LINEAR' }) => ({
  opacity: { operation: 'SET', keyframes: [{ time: 0, value, easing }] }
})
const timeline = { duration: 2, autoplay: true, loop: false, muted: false }
const note = { text: 'Note', properties: ['width'], categoryId: null }
const preset = { kind: 'opacity', settings: {}, offset: 0 }

type Change = (doc: Y.Doc, box: string) => void
type Case = [what: string, change: Change]

/** Adds a variable, or writes one's fields in the order given. */
const variable =
  (type: string | null, values: Record<string, unknown>, extra: object = {}): Change =>
  (doc) => {
    const map = mapOf({ id: 'new', name: 'New', collectionId: 'c', ...extra })
    if (type !== null) map.set('type', type)
    map.set('valuesByMode', mapOf(values))
    part(doc, 'variables').set('new', map)
  }
const setField =
  (field: string, value: unknown): Change =>
  (doc, box) =>
    fields(doc, 'nodes', box).set(field, value)
const override =
  (key: string, value: unknown): Change =>
  (doc, box) => {
    const map = new Y.Map<unknown>()
    fields(doc, 'nodes', box).set('instanceOverrides', map)
    map.set(key, { defined: true, value })
  }
/** Adds a collection, with `extra` over its usual fields. */
const collection =
  (extra: object): Change =>
  (doc) => {
    const modes = [{ modeId: 'm', name: 'Mode 1' }]
    const usual = { id: 'c', name: 'C', defaultModeId: 'm', modes, variableIds: [] }
    part(doc, 'collections').set('c', mapOf({ ...usual, ...extra }))
  }
const values = (doc: Y.Doc, id: string) => nested(fields(doc, 'variables', id), 'valuesByMode')

/** Ann's board with a layer and a number variable, both holding a value no file can keep. */
async function board() {
  boards = createBoards()
  const ann = await boards.host()
  const box = ann.draw('Box')
  await Promise.resolve()
  const { ydoc } = ann.room()
  const held = inFile({ rawNodeFields: { stackMode: UNKNOWN_VALUE } })
  fields(ydoc, 'nodes', box.id).set('source', held)
  const number = mapOf({ id: 'number', name: 'Number', type: 'FLOAT', collectionId: 'c' })
  number.set('valuesByMode', mapOf({ day: 1, night: 'dark' }))
  part(ydoc, 'variables').set('number', number)
  return { ann, ydoc, box: box.id }
}

const REFUSED: Case[] = [
  [
    'a kept value no file knows',
    setField('source', inFile({ rawNodeFields: { x: UNKNOWN_VALUE } }))
  ],
  [
    'one beside a value the layer had',
    setField('source', inFile({ rawNodeFields: { stackMode: UNKNOWN_VALUE, x: UNKNOWN_VALUE } }))
  ],
  [
    'a kept value no file knows in an override',
    override('\u001fsource', inFile({ rawNodeFields: { x: UNKNOWN_VALUE } }))
  ],
  ['a record without its parts', setField('source', {})],
  ['nothing among the overrides kept', setField('source', inFile({ symbolOverrides: [null] }))],
  ['a scale to divide by zero with', setField('componentScale', 0)],
  ['a scale that turns lengths around', setField('componentScale', -1)],
  ['a null character in a name', setField('name', 'a\0b')],
  ['a null character in a text', setField('text', 'a\0b')],
  [
    'a null character deep in a record',
    setField('source', inFile({ rawNodeFields: { a: ['\0'] } }))
  ],
  ['a null character in an override', override('\u001ftext', 'a\0b')],
  ['a null character in the name of a variable', variable('FLOAT', {}, { name: 'a\0b' })],
  ['a null character in the text of a variable', variable('STRING', { m: 'a\0b' })],
  ['a formula of another type', variable('STRING', { m: formula('FLOAT') })],
  [
    'a color expression for a number',
    variable('FLOAT', { m: { expression: 'COMPOSE_COLOR', color: BLACK, opacity: 1 } })
  ],
  ['a text for a number', variable('FLOAT', { m: 'one' })],
  ['a kept expression that is none', variable('FLOAT', { m: kept({ dataType: 5 }) })],
  ['a value of another type in one it has', (doc) => values(doc, 'number').set('day', true)],
  [
    'a type its values do not have',
    (doc) => fields(doc, 'variables', 'number').set('type', 'COLOR')
  ],
  ['a picture by a name that is no digest', setField('fills', [picture('nothing')])],
  [
    'a clip by a name that is no digest',
    setField('strokes', [{ ...picture('xy', 'videoHash'), weight: 1 }])
  ],
  ['an animation by half a digest', setField('fills', [picture('abc', 'animatedImageHash')])],
  ['a shader by a number', setField('fills', [{ ...picture('ab'), customEffectId: 5 }])],
  ['a pattern of a number', setField('fills', [{ ...picture('ab'), sourceNodeId: 5 }])],
  [
    'a picture without a digest in a region',
    setField('vectorNetwork', shape([picture('nothing')]))
  ],
  ['an outline without its path', setField('fillGeometry', [{ windingRule: 'NONZERO' }])],
  [
    'a stroke outline of text',
    setField('strokeGeometry', [{ windingRule: 'NONZERO', commandsBlob: 'M0 0' }])
  ],
  ['a letter drawn with text', setField('derivedTextGlyphs', [{ commandsBlob: 'M0 0' }])],
  [
    'a keyframe of a kind there is none of',
    setField('keyframeTracks', track({ type: 'SOUND', value: 1 }))
  ],
  [
    'a keyframe of another type',
    setField('keyframeTracks', track({ type: 'FLOAT', value: 'one' }))
  ],
  [
    'a keyframe without an easing',
    setField('keyframeTracks', track({ type: 'FLOAT', value: 1 }, null))
  ],
  ['a timeline longer than a file counts', setField('timeline', { ...timeline, duration: 1e12 })],
  ['a timeline that runs backwards', setField('timeline', { ...timeline, duration: -1 })],
  ['a preset there is none of', setField('motionPresets', [{ ...preset, kind: 'EXPLODE' }])],
  ['a note of numbers', setField('annotations', [{ ...note, properties: [5] }])],
  ['a variable bound by a number', setField('boundVariables', { width: 5 })],
  ['a collection without a mode', collection({ modes: [] })],
  ['a collection with a number for its key', collection({ key: 5 })],
  [
    'plugin data of a collection that is no text',
    collection({ pluginData: [{ pluginId: 'p', key: 'k', value: 5 }] })
  ],
  ['a variable with a number for its version', variable('FLOAT', { m: 1 }, { version: 5 })],
  ['plugin data of a variable that is none', variable('FLOAT', { m: 1 }, { pluginData: [null] })]
]

const TAKEN: Case[] = [
  [
    'a kept value a file knows',
    setField('source', inFile({ rawNodeFields: { stackMode: 'GRID' } }))
  ],
  [
    'a kept value no file knows that the layer had',
    setField('source', {
      ...inFile({ rawNodeFields: { stackMode: UNKNOWN_VALUE, x: 1 } }),
      editedFields: ['name']
    })
  ],
  ['a smaller scale', setField('componentScale', 0.5)],
  [
    'a variable of each type',
    (doc, box) => {
      const all: Record<string, unknown[]> = {
        FLOAT: [1, formula('FLOAT'), { aliasId: 'gone' }, kept({ dataType: 'EXPRESSION' })],
        TIMING: [0.2],
        STRING: ['Hi', formula('STRING')],
        BOOLEAN: [true],
        COLOR: [BLACK, { expression: 'COMPOSE_COLOR', color: BLACK, opacity: 1 }],
        EASING: [{ easing: 'LINEAR' }]
      }
      // A formula's own type has to fit what it holds.
      all.STRING[1] = { ...formula('STRING'), value: 'Hi' }
      for (const [type, list] of Object.entries(all))
        variable(type, Object.fromEntries(list.map((value, at) => [`m${at}`, value])))(doc, box)
    }
  ],
  ['a new value beside one of another type', (doc) => values(doc, 'number').set('day', 2)],
  ['another name for a variable', (doc) => fields(doc, 'variables', 'number').set('name', 'N')],
  ['a picture by its digest', setField('fills', [{ ...picture('ab01'), customEffectId: null }])],
  ['a picture that is not there yet', setField('fills', [picture(null)])],
  ['a picture in a region', setField('vectorNetwork', shape([picture('ab01')]))],
  ['an outline', setField('fillGeometry', [{ windingRule: 'NONZERO', commandsBlob: BYTES }])],
  ['a letter', setField('derivedTextGlyphs', [{ commandsBlob: BYTES }, {}])],
  ['a keyframe', setField('keyframeTracks', track({ type: 'FLOAT', value: 1 }))],
  ['a timeline', setField('timeline', timeline)],
  ['no timeline', setField('timeline', null)],
  ['a preset', setField('motionPresets', [preset])],
  ['a note', setField('annotations', [note])],
  ['a bound variable', setField('boundVariables', { width: 'number' })],
  ['a collection', collection({ key: 'k', pluginData: [{ pluginId: 'p', key: 'k', value: 'v' }] })],
  ['a variable of a library', variable('FLOAT', { m: 1 }, { key: 'k', version: '1:2' })]
]

describe('what the host cannot save', () => {
  test.each(REFUSED)('refuses %s', async (_what, change) => {
    const { ydoc, box } = await board()
    const sam = guestOf(ydoc)
    expect(sam.judge(sam.edit((doc) => change(doc, box))).kind).toBe('refused')
  })

  test.each(TAKEN)('takes %s', async (_what, change) => {
    const { ydoc, box } = await board()
    const sam = guestOf(ydoc)
    expect(sam.judge(sam.edit((doc) => change(doc, box)))).toMatchObject({ kind: 'taken' })
  })

  test('refuses a type given to values that came before it', async () => {
    const { ydoc, box } = await board()
    const sam = guestOf(ydoc)
    const first = sam.judge(sam.edit((doc) => variable(null, { m: 'text' })(doc, box)))
    if (first.kind !== 'taken') throw new Error(`Expected the values to be taken: ${first.kind}`)
    Y.applyUpdateV2(ydoc, first.update)
    const typed = sam.edit((doc) => fields(doc, 'variables', 'new').set('type', 'FLOAT'))
    expect(sam.judge(typed).kind).toBe('refused')
  })
})

test("a guest's app cleans what the host would refuse, and the edit arrives", async () => {
  boards = createBoards()
  const ann = await boards.host()
  ann.draw('Box')
  const limits = createGuestEditLimits({
    author: () => 'Sam',
    file: TEST_FILE,
    onHeldBack: () => undefined
  })
  const sam = await boards.join(ann, 'Sam', {}, limits)
  await until(() => sam.has('Box'), 'the layer')
  const { graph } = sam.editor
  const collection = graph.createCollection('Tokens')
  const number = graph.createVariable('nu\0mber', 'FLOAT', collection.id, 1)
  const text = graph.createVariable('text', 'STRING', collection.id, 'a\0b')
  const mode = collection.defaultModeId
  sam.editor.endStep()
  await until(() => ann.editor.graph.variables.has(text.id), 'the variables')
  number.valuesByMode[mode] = 'one' as VariableValue
  sam.editor.endStep()

  const source = inFile({ rawNodeFields: { a: UNKNOWN_VALUE, b: '\0' } }) as SceneNode['source']
  sam.draw('Pa\0sted', { source, text: 'a\0b' })
  sam.draw('Last')
  await until(() => ann.has('Last'), 'the layers')
  await settle()
  for (const seat of [ann, sam]) {
    const pasted = layer(seat.editor, 'Pa\uFFFDsted')
    expect(pasted?.text).toBe('a\uFFFDb')
    expect(pasted?.source.fig.rawNodeFields).toEqual({ b: '\uFFFD' })
    const { variables } = seat.editor.graph
    expect(variables.get(number.id)?.name).toBe('nu\uFFFDmber')
    expect(variables.get(number.id)?.valuesByMode).toEqual({ [mode]: 1 })
    expect(variables.get(text.id)?.valuesByMode).toEqual({ [mode]: 'a\uFFFDb' })
  }
  expect(sam.reloads).toEqual([])
  expect(ann.events.filter(({ kind }) => kind === 'edit-refused')).toEqual([])
})
