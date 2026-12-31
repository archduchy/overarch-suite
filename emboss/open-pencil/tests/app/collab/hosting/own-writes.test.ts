import { afterEach, describe, expect, test } from 'bun:test'

import { toUint8Array } from 'js-base64'

import {
  BLACK,
  FILL,
  meshFields,
  SHOWN,
  writesAfter,
  type MoreEdits,
  type Pen
} from '#tests/helpers/collab/own-writes'
import { endWaits } from '#tests/helpers/collab/until'

afterEach(endWaits)

const LENGTH = 20_000
const LONG = 'mark '.repeat(LENGTH / 5)
/** What the host's app may write for any edit: layers it moves, sizes, a few records. */
const SLACK = 4 * LENGTH
/** The least that a new route of a connector takes. */
const ROUTE = 100

const each = (act: (at: number) => void) => {
  for (let at = 0; at < SHOWN; at++) act(at)
}
/** A small picture that is one: the header is all that is read of it here. */
const PICTURE = toUint8Array(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='
)
const property = (extra: object) => [
  { id: 'says', name: 'Says', type: 'TEXT', defaultValue: 'a', ...extra }
]
const state = (extra: object) => [
  { id: 'state', name: 'State', type: 'VARIANT', defaultValue: 'one', ...extra }
]
/** The data of a spec's paragraph that shows the value of a variable. */
const mentions = (name: string) => {
  const source = `It says :token{name="${name}"}.`
  const value = JSON.stringify({ kind: 'paragraph', source })
  return [{ pluginId: 'open-pencil', key: 'specBlock', value }]
}
/** Puts a spec on the board whose paragraphs each show the value of a variable. */
function addSpec(put: Pen, name: string) {
  put.add('spec', ['SPEC', put.page])
  each((at) => put.add(`block-${at}`, ['TEXT', 'spec', { text: 'a', pluginData: mentions(name) }]))
}

/** One small edit of each kind that has the host's app write or build something by itself. */
const EDITS: Record<string, (put: Pen) => void> = {
  'a variable that texts show': (put) => put.setValue('small', 'one', LONG),
  'a variable that names another': (put) => put.setValue('small', 'one', { aliasId: 'long' }),
  'a formula of variables': (put) =>
    put.setValue('small', 'one', {
      expression: 'FORMULA',
      type: 'STRING',
      value: { operator: 'add', operands: [{ aliasId: 'long' }, { aliasId: 'long' }] }
    }),
  'the mode a page shows': (put) => {
    put.setValue('small', 'two', LONG)
    put.set(put.page, 'variableModes', { coll: 'two' })
  },
  'the mode a collection starts with': (put) => {
    put.setValue('small', 'two', LONG)
    put.collection('defaultModeId', 'two')
  },
  'the names of a collection’s modes': (put) =>
    put.collection('modes', [
      { modeId: 'one', name: LONG },
      { modeId: 'two', name: 'Two' }
    ]),
  'the list of a collection': (put) => put.collection('variableIds', ['small', LONG]),
  'a variable that names a font': (put) => put.setValue('font', 'one', LONG),
  'a colour with more in it': (put) => put.setValue('color', 'one', { ...BLACK, r: 1, more: LONG }),
  'texts bound to a value that was there': (put) =>
    each((at) => put.set(`styled-${at}`, 'boundVariables', { text: 'long' })),
  'a component’s text bound to a value that was there': (put) =>
    put.set('leaf', 'boundVariables', { text: 'long' }),
  'copies bound to a value that was there': (put) =>
    each((at) => put.override(`card-${at}`, 'leaf\u001fboundVariables/text', 'long')),
  'the text in a component': (put) => put.set('leaf', 'text', LONG),
  'the name of a layer in a component': (put) => put.set('leaf', 'name', LONG),
  'the fills in a component': (put) => put.set('box', 'fills', [{ ...FILL, more: LONG }]),
  'the plugin data in a component': (put) =>
    put.set('box', 'pluginData', [{ pluginId: 'a', key: 'b', value: LONG }]),
  'a layer added to a component': (put) => put.add('new', ['TEXT', 'card', { text: LONG }]),
  'a text property': (put) =>
    put.set('card', 'componentPropertyDefinitions', property({ defaultValue: LONG })),
  'the name of a property': (put) =>
    put.set('card', 'componentPropertyDefinitions', property({ name: LONG })),
  'the options of a set': (put) =>
    put.set('set', 'componentPropertyDefinitions', state({ variantOptions: ['one', 'two', LONG] })),
  'the name of a variant': (put) => put.set('one', 'name', `State=${LONG}`),
  'what is in a variant': (put) => put.set('one-text', 'text', LONG),
  'the component instances show': (put) => {
    put.set('other-text', 'text', LONG)
    each((at) => put.set(`card-${at}`, 'componentId', 'other'))
  },
  'the font of a text style': (put) => put.set('text-style', 'fontFamily', LONG),
  'the name of a style': (put) => put.set('fill-style', 'name', LONG),
  'the fills of a style': (put) => put.set('fill-style', 'fills', [{ ...FILL, more: LONG }]),
  'the effects of a style': (put) =>
    put.set('effect-style', 'effects', [
      {
        type: 'DROP_SHADOW',
        color: BLACK,
        offset: { x: 0, y: 1 },
        radius: 1,
        spread: 0,
        visible: true,
        more: LONG
      }
    ]),
  'a style that goes': (put) => put.remove('text-style'),
  'a component that goes': (put) => put.remove('card'),
  'the texts of an auto layout': (put) => put.set('row-0', 'text', LONG),
  'what lines are tied to': (put) => put.set('card', 'x', 900),
  'a comment': (put) => put.comment(LONG),
  'a prototype link': (put) =>
    put.set('box', 'interactions', [
      { id: 'x', trigger: { type: 'ON_CLICK' }, actions: [{ type: 'BACK', more: LONG }] }
    ]),
  'a spec that mentions a variable': (put) => addSpec(put, 'long'),
  'meshes that share a picture': (put) => {
    const image = put.image(PICTURE)
    const mesh = meshFields(image)
    each((at) =>
      put.add(`mesh-${at}`, ['RECTANGLE', put.page, { ...mesh, width: 900 + at, height: 900 }])
    )
  },
  'meshes without a picture': (put) =>
    each((at) =>
      put.add(`mesh-${at}`, [
        'RECTANGLE',
        put.page,
        { ...meshFields(`${at}`.padStart(40, 'a')), width: 900, height: 900 }
      ])
    ),
  'copies as older rooms kept them': (put) =>
    each((at) => {
      put.add(`old-${at}`, ['INSTANCE', put.page, { componentId: 'card' }])
      put.add(`old-text-${at}`, ['TEXT', `old-${at}`, { text: LONG, componentId: 'leaf' }])
    }),
  'layers that say they are copies': (put) =>
    each((at) => put.set(`Icard-${at};leaf`, 'text', 'junk '.repeat(LENGTH / 5)))
}

describe('what the host’s app writes by itself for a guest’s edit is the guest’s: ', () => {
  test.each(Object.entries(EDITS))(
    '%s',
    async (_what, edit) => {
      const done = await writesAfter(LONG, edit)
      // An edit the board does not take has the host write nothing.
      if (done) expect(done.wrote).toBeLessThan(done.charged + SLACK)
    },
    // It takes 8 seconds.
    25_000
  )

  test('also in a spec it draws again', async () => {
    const done = await writesAfter(LONG, (put) => addSpec(put, 'small'), {
      count: 1,
      edit: (put) => put.setValue('small', 'one', LONG)
    })
    // It is refused, or drawn and charged.
    if (!done) return
    expect(done.textOf('block-0')).toContain(LONG.trim())
    expect(done.wrote).toBeLessThan(done.charged + SLACK)
    // It takes 11 seconds.
  }, 34_000)

  test('and a spec is drawn', async () => {
    const said = 'said '.repeat(50)
    const done = await writesAfter(LONG, (put) => addSpec(put, 'small'), {
      count: 1,
      edit: (put) => put.setValue('small', 'one', said)
    })
    expect(done?.textOf('block-0')).toContain(said.trim())
    expect(done?.wrote).toBeGreaterThan(SHOWN * said.length)
    // It takes 11 seconds.
  }, 34_000)

  test('and it does write some', async () => {
    const lines = await writesAfter(LONG, EDITS['what lines are tied to'])
    expect(lines?.wrote).toBeGreaterThan(SHOWN * ROUTE)
    expect(lines?.charged).toBeGreaterThan(SHOWN * ROUTE)
    // It takes 8 seconds.
  }, 25_000)
})

/** What the host's app writes over and over, as large as before each time: its history stays. */
describe('charges the guest for what it writes again and again: ', () => {
  const COUNT = 400
  const NUMBERS = ['x', 'y', 'opacity', 'strokeWeight', 'cornerRadius', 'itemSpacing'] as const
  const again: MoreEdits = {
    count: 6,
    edit: (put, index) => put.setValue('size', 'one', index % 2 ? 10 : 20)
  }

  test('numbers of many layers bound to one variable', async () => {
    const bound = Object.fromEntries(NUMBERS.map((field) => [field, 'size']))
    const done = await writesAfter(
      LONG,
      (put) => {
        put.variable('size', 'FLOAT', { one: 10, two: 20 })
        for (let at = 0; at < COUNT; at++)
          put.add(`many-${at}`, ['RECTANGLE', put.page, { boundVariables: bound }])
      },
      again
    )
    expect(done?.wrote).toBeLessThan((done?.charged ?? 0) + SLACK)
    // It takes 23 seconds.
  }, 68_000)

  test('a spec with a long text of the same length', async () => {
    const said = (letter: string) => letter.repeat(LENGTH / 4)
    const done = await writesAfter(LONG, (put) => addSpec(put, 'small'), {
      count: 12,
      edit: (put, index) => put.setValue('small', 'one', said(index % 2 ? 'a' : 'b'))
    })
    expect(done?.wrote).toBeLessThan((done?.charged ?? 0) + SLACK)
    // It takes 37 seconds.
  }, 111_000)

  test('a field of the guest’s, which stays the guest’s', async () => {
    const heavy = { ...FILL, more: LONG }
    const done = await writesAfter(
      LONG,
      (put) =>
        each((at) =>
          put.add(`heavy-${at}`, [
            'RECTANGLE',
            put.page,
            { fills: [heavy], boundVariables: { 'fills/0/color': 'color' } }
          ])
        ),
      { count: 1, edit: (put) => put.setValue('color', 'one', { ...BLACK, g: 1 }) }
    )
    expect(done?.charged).toBeGreaterThan(-SLACK)
    // It takes 10 seconds.
  }, 31_000)
})
