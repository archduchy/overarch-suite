import { afterEach, describe, expect, test } from 'bun:test'

import {
  createBoards,
  layer,
  settle,
  TEST_FILE,
  until,
  type Boards
} from '#collab-tests/hosting/boards'
import {
  fields,
  guestOf,
  inFile,
  interactions,
  mapOf,
  opensInFile,
  part
} from '#collab-tests/hosting/edits'
import { createGuestEditLimits, type HeldBack } from '#collab/hosting/index'

import {
  defaultPrototypeTransition,
  MAX_ACTION_DEPTH,
  MAX_ACTIONS,
  type PrototypeAction
} from '@open-pencil/scene-graph/prototype'

const KNOWN = 'https://known.example/'
const NEW = 'https://new.example/'

let boards: Boards | null = null
afterEach(async () => {
  await boards?.close()
  boards = null
})

const url = (address: string) => ({ type: 'URL', url: address })
/** `action` inside conditionals `depth` deep, in the last block of each. */
function inside(action: unknown, depth = 1): unknown {
  if (depth === 0) return action
  const blocks = [
    { condition: false, actions: [] },
    { condition: null, actions: [inside(action, depth - 1)] }
  ]
  return { type: 'CONDITIONAL', blocks }
}
const CLICK = { type: 'ON_CLICK' }
const AT_ONCE = { type: 'AFTER_TIMEOUT', delay: 0 }
const doing = (trigger: unknown, ...actions: unknown[]) => [{ id: 'x', trigger, actions }]

/** Whether the host takes `value` as the interactions of a layer, with a page opened by a click. */
async function verdict(field: string, value: unknown) {
  boards ??= createBoards()
  const ann = await boards.host()
  const { id } = ann.draw('Box', { interactions: interactions('ON_CLICK', KNOWN) as never })
  await Promise.resolve()
  const sam = guestOf(ann.room().ydoc)
  return sam.judge(
    sam.edit((doc) => {
      const box = fields(doc, 'nodes', id)
      if (field !== 'override') box.set(field, value)
      else box.set('instanceOverrides', mapOf({ '\u001finteractions': { defined: true, value } }))
    })
  ).kind
}

const deep = Array.from({ length: MAX_ACTION_DEPTH }, (_, index) => index + 1)
const record = (interactionType: string, actions: unknown[]) => ({
  prototypeInteractions: [{ event: { interactionType }, actions }]
})
const branch = (actions: unknown[], more: object = {}) => ({
  connectionType: 'CONDITIONAL',
  conditionalActions: [{ actions }],
  ...more
})
const kept = (data: object) => ({ type: 'OTHER', kind: 'X', data })

describe('a guest may not hide an address in a conditional', () => {
  test.each(deep)('a new page, %i deep', async (depth) => {
    expect(await verdict('interactions', doing(CLICK, inside(url(NEW), depth)))).toBe('refused')
  })

  test.each(deep)('a known page that a timer opens, %i deep', async (depth) => {
    const value = doing(AT_ONCE, inside(url(KNOWN), depth))
    expect(await verdict('interactions', value)).toBe('refused')
  })

  const hidden: [string, string, unknown][] = [
    ['an instance’s override', 'override', doing(CLICK, inside(url(NEW), 2))],
    ['a timer of an override', 'override', doing(AT_ONCE, inside(url(KNOWN), 2))],
    ['a kept record', 'interactions', doing(CLICK, inside(kept(opensInFile(NEW)), 2))],
    ['a kept conditional', 'interactions', doing(CLICK, kept(branch([opensInFile(NEW)])))],
    [
      'a kept conditional that says a click opens it',
      'interactions',
      doing(
        AT_ONCE,
        kept(branch([branch([opensInFile(KNOWN)])], { event: { interactionType: 'ON_CLICK' } }))
      )
    ],
    [
      'a block that says a click opens it',
      'source',
      inFile({
        rawNodeFields: record('AFTER_TIMEOUT', [
          {
            connectionType: 'CONDITIONAL',
            conditionalActions: [
              { event: { interactionType: 'ON_CLICK' }, actions: [opensInFile(KNOWN)] }
            ]
          }
        ])
      })
    ],
    [
      'the raw fields of a file',
      'source',
      inFile({ rawNodeFields: record('ON_CLICK', [branch([branch([opensInFile(NEW)])])]) })
    ],
    [
      'the overrides of a file',
      'source',
      inFile({ symbolOverrides: [record('ON_CLICK', [branch([opensInFile(NEW)])])] })
    ],
    [
      'a field a conditional does not have',
      'interactions',
      doing(CLICK, { type: 'CONDITIONAL', blocks: [], data: opensInFile(NEW), more: url(NEW) })
    ],
    [
      'a value the app keeps without knowing it',
      'interactions',
      doing(CLICK, {
        type: 'SET_VARIABLE',
        variableId: 'v',
        value: {
          expression: 'UNSUPPORTED',
          function: 'X',
          value: { value: { deep: opensInFile(NEW) } },
          references: [],
          modes: []
        }
      })
    ],
    [
      'a condition',
      'interactions',
      doing(CLICK, { type: 'CONDITIONAL', blocks: [{ condition: url(NEW), actions: [] }] })
    ]
  ]
  test.each(hidden)('%s', async (_what, field, value) => {
    expect(await verdict(field, value)).toBe('refused')
  })
})

const compare = (size: number): unknown =>
  size === 0 ? 1 : { operator: 'add', operands: [compare(size - 1), compare(size - 1)] }
const setting = (value: unknown) => ({ type: 'SET_VARIABLE', variableId: 'v', value })
const formula = (value: unknown, type = 'FLOAT') => ({ expression: 'FORMULA', type, value })

describe('a guest may not send what no app makes', () => {
  const malformed: [string, ...unknown[]][] = [
    ['conditionals deeper than the check looks', inside({ type: 'BACK' }, MAX_ACTION_DEPTH + 1)],
    [
      'more actions than play',
      ...Array.from({ length: MAX_ACTIONS + 1 }, () => ({ type: 'BACK' }))
    ],
    [
      'more actions than play, inside blocks',
      ...Array.from({ length: MAX_ACTIONS / 2 }, () => inside({ type: 'BACK' }))
    ],
    ['a formula of too many parts', setting(formula(compare(13)))],
    ['a formula that is no formula', setting(formula({ operator: 'run', operands: [1] }))],
    ['a formula of the wrong type', setting(formula({ operator: 'not', operands: [true] }))],
    ['a value of no kind', setting({ other: 1 })],
    ['a kept value without its record', setting({ expression: 'UNSUPPORTED', function: 'X' })],
    ['a variable that is no name', { type: 'SET_VARIABLE', variableId: {}, value: 1 }],
    ['a mode that is no name', { type: 'SET_VARIABLE_MODE', collectionId: 'c', modeId: 3 }],
    ['blocks that are no list', { type: 'CONDITIONAL', blocks: { length: 1 } }],
    ['a block without actions', { type: 'CONDITIONAL', blocks: [{ condition: null }] }],
    ['an action of an unknown type', inside({ type: 'RUN' })],
    ['a link without its animation', inside({ type: 'NODE', targetId: null })]
  ]
  test.each(malformed)('%s', async (_what, ...actions) => {
    expect(await verdict('interactions', doing(CLICK, ...actions))).toBe('refused')
  })

  test('a variable that holds something else', async () => {
    boards = createBoards()
    const ann = await boards.host()
    const variable = { id: 'v', name: 'count', type: 'FLOAT', collectionId: 'c' }
    const setTo = (value: unknown) => {
      // An edit after a refused one waits for it, so each has a guest of its own.
      const sam = guestOf(ann.room().ydoc)
      return sam.judge(
        sam.edit((doc) =>
          part(doc, 'variables').set('v', mapOf({ ...variable, valuesByMode: mapOf({ m: value }) }))
        )
      ).kind
    }
    expect(setTo(formula(compare(13)))).toBe('refused')
    expect(setTo({ expression: 'FORMULA' })).toBe('refused')
    expect(setTo(mapOf({}))).toBe('refused')
    expect(setTo(formula({ operator: 'add', operands: [{ aliasId: 'v' }, 1] }))).toBe('taken')
  })
})

const ordinary = [
  { type: 'NONE' },
  { type: 'BACK' },
  { type: 'CLOSE' },
  url(KNOWN),
  {
    type: 'NODE',
    targetId: 'n',
    navigation: 'OVERLAY',
    transition: { ...defaultPrototypeTransition(), matchLayers: true },
    overlayOffset: { x: 1, y: 2 }
  },
  setting(4),
  setting('text'),
  setting({ aliasId: 'v' }),
  setting({ r: 1, g: 0, b: 0, a: 1 }),
  setting({ expression: 'COMPOSE_COLOR', color: { aliasId: 'v' }, opacity: 50 }),
  setting(formula({ operator: 'add', operands: [{ aliasId: 'v' }, 1] })),
  setting({
    expression: 'UNSUPPORTED',
    function: 'KEYFRAME',
    value: { dataType: 'EXPRESSION' },
    references: [null, 'v'],
    modes: []
  }),
  { type: 'SET_VARIABLE', variableId: null, value: null },
  { type: 'SET_VARIABLE_MODE', collectionId: 'c', modeId: 'm' },
  kept({ connectionType: 'VIDEO' })
]

describe('what people do on a board passes', () => {
  test('every action, alone and inside conditionals', async () => {
    const all = [...ordinary, ...deep.map((depth) => inside({ type: 'BACK' }, depth))]
    const triggers = [
      CLICK,
      { type: 'ON_KEY_DOWN', keyCodes: [13] },
      { type: 'MOUSE_UP', delay: 1 }
    ]
    expect(await verdict('interactions', doing(CLICK, ...all, inside(url(KNOWN), 3)))).not.toBe(
      'refused'
    )
    expect(await verdict('override', doing(CLICK, ...all))).not.toBe('refused')
    const plain = all.filter((action) => !('url' in (action as object)))
    for (const trigger of [...triggers, AT_ONCE])
      expect(await verdict('interactions', doing(trigger, ...plain))).not.toBe('refused')
  })

  test('a link a guest may not add leaves its conditional, and nothing else does', async () => {
    boards = createBoards()
    const ann = await boards.host()
    ann.draw('Known', { interactions: interactions('ON_CLICK', KNOWN) as never })
    const held: HeldBack[] = []
    const limits = createGuestEditLimits({
      author: () => 'Sam',
      file: TEST_FILE,
      onHeldBack: (what) => what.forEach((kind) => held.push(kind))
    })
    const sam = await boards.join(ann, 'Sam', {}, limits)
    const conditional = (address: string): PrototypeAction => ({
      type: 'CONDITIONAL',
      blocks: [
        { condition: true, actions: [{ type: 'BACK' }, { type: 'URL', url: address }] },
        { condition: null, actions: [{ type: 'URL', url: KNOWN }] }
      ]
    })
    const draw = (name: string, ...actions: PrototypeAction[]) =>
      sam.draw(name, { interactions: [{ id: 'i', trigger: { type: 'ON_CLICK' }, actions }] })
    draw('Pasted', conditional(NEW))
    draw('Copied', conditional(KNOWN))
    let tooDeep: PrototypeAction = { type: 'BACK' }
    for (let depth = 0; depth <= MAX_ACTION_DEPTH; depth++)
      tooDeep = { type: 'CONDITIONAL', blocks: [{ condition: true, actions: [tooDeep] }] }
    draw('Deep', { type: 'CLOSE' }, tooDeep)
    draw('Many', ...Array.from({ length: MAX_ACTIONS + 1 }, () => ({ type: 'BACK' as const })))
    await until(() => ann.has('Many'), 'the layers')
    for (const seat of [ann, sam]) {
      const actions = (name: string) => layer(seat.editor, name)?.interactions.at(0)?.actions
      expect(actions('Pasted')).toEqual([
        {
          type: 'CONDITIONAL',
          blocks: [
            { condition: true, actions: [{ type: 'BACK' }, { type: 'NONE' }] },
            { condition: null, actions: [{ type: 'URL', url: KNOWN }] }
          ]
        }
      ])
      expect(actions('Copied')).toEqual([conditional(KNOWN)])
      expect(actions('Deep')).toEqual([{ type: 'CLOSE' }, { type: 'NONE' }])
      expect(layer(seat.editor, 'Many')?.interactions).toEqual([])
    }
    expect(new Set(held)).toEqual(new Set(['links']))
    await settle()
    expect(sam.reloads).toEqual([])
    expect(ann.events.filter(({ kind }) => kind === 'edit-refused')).toEqual([])
  })
})
