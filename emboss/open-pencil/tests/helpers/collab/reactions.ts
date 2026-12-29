import { BLACK, FILL, SHOWN, type Pen } from './own-writes'

const LONG = 'mark '.repeat(200)

/** Two values of the same length that take turns, so nothing grows but what is kept of the past. */
const turn = <T>(index: number, one: T, other: T) => (index % 2 ? one : other)
const said = (index: number) => turn(index, LONG, LONG.toUpperCase())
const all = (act: (at: number) => void) => {
  for (let at = 0; at < SHOWN; at++) act(at)
}
const mentions = (name: string) => {
  const source = `It says :token{name="${name}"}.`
  const value = JSON.stringify({ kind: 'paragraph', source })
  return [{ pluginId: 'open-pencil', key: 'specBlock', value }]
}
const nothing = () => undefined

/** What is there first, and a step that can be taken over and over. */
type Reaction = [first: (put: Pen) => void, step: (put: Pen, index: number) => void]

/** What has the host's app do something by itself, over and over: what is there first, and a step. */
export const REACTIONS: Record<string, Reaction> = {
  'the text of a variable': [nothing, (put, at) => put.setValue('small', 'one', said(at))],
  'what another variable names': [nothing, (put, at) => put.setValue('long', 'one', said(at))],
  'a number for many fields': [
    (put) => {
      put.variable('size', 'FLOAT', { one: 10, two: 20 })
      const fields = ['width', 'height', 'opacity', 'strokeWeight', 'cornerRadius', 'itemSpacing']
      const boundVariables = Object.fromEntries(fields.map((field) => [field, 'size']))
      for (let at = 0; at < 100; at++)
        put.add(`many-${at}`, ['RECTANGLE', put.page, { boundVariables }])
    },
    (put, at) => put.setValue('size', 'one', turn(at, 10, 20))
  ],
  'a colour': [
    nothing,
    (put, at) => put.setValue('color', 'one', { ...BLACK, r: turn(at, 0.5, 1) })
  ],
  'a font': [nothing, (put, at) => put.setValue('font', 'one', turn(at, 'Inter', 'Lora1'))],
  'the mode of a page': [
    nothing,
    (put, at) => put.set(put.page, 'variableModes', { coll: turn(at, 'one', 'two') })
  ],
  'the mode a collection starts with': [
    nothing,
    (put, at) => put.collection('defaultModeId', turn(at, 'one', 'two'))
  ],
  'a text style': [nothing, (put, at) => put.set('text-style', 'fontSize', turn(at, 12, 13))],
  'a fill style': [
    nothing,
    (put, at) => put.set('fill-style', 'fills', [{ ...FILL, opacity: turn(at, 0.4, 0.5) }])
  ],
  'the text in a component': [nothing, (put, at) => put.set('leaf', 'text', said(at))],
  'the name of a layer in a component': [nothing, (put, at) => put.set('leaf', 'name', said(at))],
  'the fills in a component': [
    nothing,
    (put, at) => put.set('box', 'fills', [{ ...FILL, opacity: turn(at, 0.4, 0.5) }])
  ],
  'the plugin data in a component': [
    nothing,
    (put, at) => put.set('box', 'pluginData', [{ pluginId: 'a', key: 'b', value: said(at) }])
  ],
  'a layer in a component that comes and goes': [
    nothing,
    (put, at) => (at % 2 ? put.remove('new') : put.add('new', ['TEXT', 'card', { text: LONG }]))
  ],
  'a text property': [
    nothing,
    (put, at) =>
      put.set('card', 'componentPropertyDefinitions', [
        { id: 'says', name: 'Says', type: 'TEXT', defaultValue: said(at) }
      ])
  ],
  'the name of a variant': [
    nothing,
    (put, at) => put.set('one', 'name', `State=${turn(at, 'one', 'uno')}`)
  ],
  'the component instances show': [
    nothing,
    (put, at) => all((card) => put.set(`card-${card}`, 'componentId', turn(at, 'card', 'other')))
  ],
  'the size of a text in an auto layout': [
    nothing,
    (put, at) => put.set('row-0', 'text', said(at))
  ],
  'what lines are tied to': [nothing, (put, at) => put.set('leaf', 'x', turn(at, 900, 400))],
  'a layer lines are tied to': [nothing, (put, at) => put.set('bound-0', 'x', turn(at, 900, 400))],
  'a spec that shows a variable': [
    (put) => {
      put.add('spec', ['SPEC', put.page])
      all((at) => {
        const extra = { text: 'a', pluginData: mentions('small') }
        put.add(`block-${at}`, ['TEXT', 'spec', extra])
      })
    },
    (put, at) => put.setValue('small', 'one', said(at))
  ],
  'a comment on a layer that goes': [
    nothing,
    (put, at) => {
      if (at % 2) put.remove('pinned')
      else put.add('pinned', ['RECTANGLE', put.page])
      put.comment(said(at), 'pinned')
    }
  ]
}
