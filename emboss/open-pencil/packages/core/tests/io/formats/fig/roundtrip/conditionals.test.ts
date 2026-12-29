import { expect, test } from 'bun:test'

import { encodeArchive, open } from '#core-tests/helpers/fig/archive'
import { layerNamed, recordsOf } from '#core-tests/helpers/fig/patch'

import { exportFigFile } from '@open-pencil/core/io/formats/fig'
import { parseFigBuffer } from '@open-pencil/fig'
import type { NodeChange } from '@open-pencil/kiwi/fig/codec'
import { SceneGraph, type VariableValue } from '@open-pencil/scene-graph'
import {
  defaultPrototypeTransition,
  mapPrototypeVariables,
  MAX_ACTION_DEPTH,
  type PrototypeAction,
  type PrototypeInteraction
} from '@open-pencil/scene-graph/prototype'
import { parseFormulaValue } from '@open-pencil/scene-graph/variables'
import { expectDefined } from '@open-pencil/test-support/assert'

import { releaseFigArchive } from '#core/kiwi/fig/session/archive/access'

/**
 * A button on a screen, with a variable of each kind the actions set, in a collection of two modes.
 * `library` publishes the variables and their collection, as a file that uses a library holds them.
 */
function setup(library = false) {
  const graph = new SceneGraph()
  const [page] = graph.getPages()
  const shared = (key: string) => (library ? { key, version: '3:1' } : {})
  const made = graph.createCollection('Numbers')
  const wide = 'wide'
  const numbers = {
    ...made,
    ...shared('numbers-key'),
    modes: [...made.modes, { modeId: wide, name: 'Wide' }]
  }
  graph.addCollection(numbers)
  const variable = (
    name: string,
    type: 'FLOAT' | 'BOOLEAN' | 'STRING' | 'COLOR',
    value: VariableValue
  ) => {
    const created = graph.createVariable(name, type, numbers.id, value)
    const both = Object.fromEntries(numbers.modes.map(({ modeId }) => [modeId, value]))
    graph.addVariable({ ...created, ...shared(`${name}-key`), valuesByMode: both })
    return created.id
  }
  const count = variable('count', 'FLOAT', 1)
  const shown = variable('shown', 'BOOLEAN', false)
  const label = variable('label', 'STRING', 'Hi')
  const color = variable('color', 'COLOR', { r: 1, g: 0, b: 0, a: 1 })
  const home = graph.createNode('FRAME', page.id, { name: 'Home', width: 100, height: 100 })
  const next = graph.createNode('FRAME', page.id, { name: 'Next', x: 200, width: 100, height: 100 })
  const button = graph.createNode('RECTANGLE', home.id, { name: 'Button', width: 40, height: 20 })
  const formula = (source: string, type: 'FLOAT' | 'BOOLEAN' | 'STRING') =>
    parseFormulaValue(graph, source, { type, name: 'It' })
  const act = (...actions: PrototypeAction[]) =>
    graph.updateNode(button.id, {
      interactions: [{ id: '7:1', trigger: { type: 'ON_CLICK' }, actions }]
    })
  const go: PrototypeAction = {
    type: 'NODE',
    targetId: next.id,
    navigation: 'NAVIGATE',
    transition: defaultPrototypeTransition()
  }
  return { graph, numbers, wide, count, shown, label, color, button, formula, act, go }
}

const set = (
  variableId: string,
  value: Extract<PrototypeAction, { type: 'SET_VARIABLE' }>['value']
) => ({ type: 'SET_VARIABLE', variableId, value }) as const

/** Every kind of value, a mode, and conditionals inside one another. */
function everyAction(made: ReturnType<typeof setup>): PrototypeAction[] {
  const { numbers, wide, count, shown, label, color, formula, go } = made
  return [
    set(count, 4),
    set(count, formula('{count} * 2 + 1', 'FLOAT')),
    set(shown, formula('not {shown}', 'BOOLEAN')),
    set(shown, true),
    set(label, 'Bye'),
    set(label, { aliasId: label }),
    set(color, { r: 0, g: 0, b: 1, a: 0.5 }),
    set(color, { expression: 'COMPOSE_COLOR', color: { aliasId: color }, opacity: 0.5 }),
    { type: 'SET_VARIABLE', variableId: count, value: null },
    { type: 'SET_VARIABLE', variableId: null, value: null },
    { type: 'SET_VARIABLE_MODE', collectionId: numbers.id, modeId: wide },
    { type: 'SET_VARIABLE_MODE', collectionId: null, modeId: null },
    {
      type: 'CONDITIONAL',
      blocks: [
        {
          condition: formula('{count} > 3', 'BOOLEAN'),
          actions: [
            {
              type: 'CONDITIONAL',
              blocks: [
                { condition: { aliasId: shown }, actions: [go, set(shown, false)] },
                { condition: null, actions: [{ type: 'URL', url: 'https://example.com' }] }
              ]
            }
          ]
        },
        { condition: true, actions: [] },
        { condition: null, actions: [set(count, 0)] }
      ]
    },
    { type: 'CONDITIONAL', blocks: [] }
  ]
}

/** `interactions` of one graph with the IDs another graph gave the same variables and modes. */
function inTerms(
  from: SceneGraph,
  to: SceneGraph,
  interactions: PrototypeInteraction[]
): PrototypeInteraction[] {
  const named = (id: string) => from.variables.get(id)?.name
  const variable = (id: string) =>
    [...to.variables.values()].find(({ name }) => name === named(id))?.id ?? id
  const [collection] = to.variableCollections.values()
  const modes = [...from.variableCollections.values()].flatMap(({ modes: all }) => all)
  return mapPrototypeVariables(interactions, {
    variable,
    collection: () => collection.id,
    mode: (id) => {
      const name = modes.find(({ modeId }) => modeId === id)?.name
      return collection.modes.find((mode) => mode.name === name)?.modeId ?? id
    }
  })
}

const reopen = async (graph: SceneGraph) => open(await exportFigFile(graph))

/** An action as a file holds it. */
type ActionRecord = Record<string, unknown>

/** The action records of the button. */
function actionsIn(bytes: Uint8Array): ActionRecord[] {
  const record = [...recordsOf(bytes).values()].find(({ name }) => name === 'Button')
  return expectDefined(
    record?.prototypeInteractions as NodeChange[] | undefined,
    'interactions'
  ).flatMap(({ actions }) => actions as ActionRecord[])
}

test.each([
  ['of this file', false],
  ['of a library', true]
])('actions that set variables %s come back as they were', async (_what, library) => {
  const made = setup(library)
  made.act(...everyAction(made))
  const [wanted] = made.button.interactions

  const reopened = await reopen(made.graph)
  const back = layerNamed(reopened, 'Button').interactions
  const [read] = inTerms(reopened, made.graph, back)
  const next = layerNamed(reopened, 'Next').id
  expect(
    JSON.parse(JSON.stringify(read).replaceAll(next, layerNamed(made.graph, 'Next').id))
  ).toEqual(wanted)
})

test('a library’s variables and collection are named by their keys, others by their record', async () => {
  const local = setup()
  local.act(...everyAction(local))
  const published = setup(true)
  published.act(...everyAction(published))
  const own = JSON.stringify(actionsIn(await exportFigFile(local.graph)))
  const keyed = JSON.stringify(actionsIn(await exportFigFile(published.graph)))
  expect(own).not.toContain('assetRef')
  for (const key of ['count-key', 'shown-key', 'label-key', 'color-key', 'numbers-key'])
    expect(keyed).toContain(key)
  expect(actionsIn(await exportFigFile(published.graph))[0]).toMatchObject({
    connectionType: 'SET_VARIABLE',
    targetVariable: { id: { assetRef: { key: 'count-key', version: '3:1' } } },
    targetVariableData: { dataType: 'FLOAT', resolvedDataType: 'FLOAT', value: { floatValue: 4 } }
  })
})

/** The file of `made` with `change` applied to its button's action records. */
async function changed(
  made: ReturnType<typeof setup>,
  change: (actions: ActionRecord[]) => void
): Promise<Uint8Array> {
  const parsed = parseFigBuffer((await exportFigFile(made.graph)).slice().buffer)
  const record = expectDefined(
    parsed.nodeChanges.find(({ name }) => name === 'Button'),
    'button record'
  )
  const [interaction] = record.prototypeInteractions as { actions: ActionRecord[] }[]
  change(interaction.actions)
  return encodeArchive(parsed)
}

/** The layer edited in a way that has the file write its record anew, but not its interactions. */
async function savedAgain(bytes: Uint8Array) {
  const graph = await open(bytes)
  const button = layerNamed(graph, 'Button')
  graph.updateNode(button.id, { width: 55 })
  releaseFigArchive(graph)
  return { graph, button, bytes: await exportFigFile(graph) }
}

/** An expression this app keeps rather than computes. */
const lookup = {
  dataType: 'EXPRESSION',
  resolvedDataType: 'BOOLEAN',
  value: { expressionValue: { expressionFunction: 'RESOLVE_VARIANT', expressionArguments: [] } }
}

test('actions nobody edited are written back as the file had them', async () => {
  const made = setup()
  made.act(...everyAction(made))
  const bytes = await changed(made, (actions) => {
    // What a file may hold beside what the model knows, at the top and inside a block.
    actions[0].openUrlInNewTab = true
    const [block] = actions[12].conditionalActions as { condition: unknown; actions: object[] }[]
    Object.assign(block.actions[0], { openUrlInNewTab: true })
  })
  const again = await savedAgain(bytes)
  expect(actionsIn(again.bytes)).toEqual(actionsIn(bytes))
})

test('an edit inside one block leaves what the file held in the others', async () => {
  const made = setup()
  made.act({
    type: 'CONDITIONAL',
    blocks: [
      { condition: true, actions: [set(made.count, 1)] },
      { condition: null, actions: [set(made.count, 2)] }
    ]
  })
  const bytes = await changed(made, ([action]) => {
    const blocks = action.conditionalActions as { condition: unknown; actions: object[] }[]
    blocks[0].condition = lookup
    Object.assign(blocks[1].actions[0], { openUrlInNewTab: true })
  })
  const graph = await open(bytes)
  const button = layerNamed(graph, 'Button')
  const interactions = structuredClone(button.interactions)
  const [action] = interactions[0].actions
  if (action.type !== 'CONDITIONAL') throw new Error('No conditional')
  expect(action.blocks[0].condition).toMatchObject({
    expression: 'UNSUPPORTED',
    function: 'RESOLVE_VARIANT'
  })
  action.blocks[0].actions = [{ type: 'BACK' }]
  graph.updateNode(button.id, { interactions })
  const [record] = actionsIn(await exportFigFile(graph))
  expect(record.conditionalActions).toMatchObject([
    { condition: lookup, actions: [{ connectionType: 'BACK' }] },
    { actions: [{ connectionType: 'SET_VARIABLE', openUrlInNewTab: true }] }
  ])
})

test('an action the model has no form for is kept whole, inside a block too', async () => {
  const made = setup()
  made.act(set(made.count, 1), {
    type: 'CONDITIONAL',
    blocks: [{ condition: true, actions: [set(made.count, 2)] }]
  })
  const alias = {
    stablePathToNode: { guids: [{ sessionID: 1, localID: 2 }] },
    nodeField: 'MISSING'
  }
  const bytes = await changed(made, (actions) => {
    const [block] = actions[1].conditionalActions as { actions: ActionRecord[] }[]
    for (const action of [actions[0], block.actions[0]])
      action.targetVariable = { nodeFieldAlias: alias }
  })
  const { graph, bytes: again } = await savedAgain(bytes)
  expect(layerNamed(graph, 'Button').interactions[0].actions).toMatchObject([
    { type: 'OTHER', kind: 'SET_VARIABLE' },
    { type: 'CONDITIONAL', blocks: [{ actions: [{ type: 'OTHER', kind: 'SET_VARIABLE' }] }] }
  ])
  expect(actionsIn(again)).toEqual(actionsIn(bytes))
})

test('the older fields of a set variable action are read, and replaced by an edit', async () => {
  const made = setup()
  made.act(set(made.count, 1))
  const bytes = await changed(made, ([action]) => {
    const { id } = action.targetVariable as { id: { guid: unknown } }
    delete action.targetVariable
    delete action.targetVariableData
    action.targetVariableID = id.guid
    action.targetVariableValue = { floatValue: 7 }
  })
  const graph = await open(bytes)
  const button = layerNamed(graph, 'Button')
  const [{ actions }] = button.interactions
  const count = expectDefined([...graph.variables.values()].find(({ name }) => name === 'count')).id
  expect(actions).toEqual([set(count, 7)])
  graph.updateNode(button.id, {
    interactions: [{ ...button.interactions[0], actions: [set(count, 8)] }]
  })
  const [record] = actionsIn(await exportFigFile(graph))
  expect(record).not.toHaveProperty('targetVariableID')
  expect(record).not.toHaveProperty('targetVariableValue')
  expect(record).toMatchObject({ targetVariableData: { value: { floatValue: 8 } } })
})

test('a file still saves with actions of variables that are gone', async () => {
  const made = setup()
  made.act(...everyAction(made), {
    type: 'CONDITIONAL',
    blocks: [{ condition: { aliasId: 'gone' }, actions: [{ type: 'BACK' }] }]
  })
  const { graph, count, shown, numbers } = made
  graph.removeVariable(count)
  graph.removeVariable(shown)
  graph.removeCollection(numbers.id)
  const reopened = await reopen(graph)
  const [{ actions }] = layerNamed(reopened, 'Button').interactions
  expect(actions).toHaveLength(15)
  // Not an else, which would start to play.
  expect(actions[14]).toMatchObject({ type: 'CONDITIONAL', blocks: [{ condition: false }] })
})

test('conditionals deeper than the model reads are kept as the file has them', async () => {
  const made = setup()
  let deep: PrototypeAction = { type: 'BACK' }
  for (let depth = 0; depth < MAX_ACTION_DEPTH; depth++)
    deep = { type: 'CONDITIONAL', blocks: [{ condition: true, actions: [deep] }] }
  made.act(deep)
  const bytes = await changed(made, (actions) => {
    const [action] = actions
    actions[0] = {
      ...structuredClone(action),
      conditionalActions: [{ actions: [action], condition: lookup }]
    }
  })
  const { graph, bytes: again } = await savedAgain(bytes)
  expect(JSON.stringify(layerNamed(graph, 'Button').interactions)).toContain('"OTHER"')
  expect(actionsIn(again)).toEqual(actionsIn(bytes))
})

test('actions no file can hold are left out, and the file still saves', async () => {
  const made = setup()
  const { graph, button, count } = made
  const lying = { type: 'OTHER', kind: 'X', data: { connectionType: 'NO_SUCH_THING' } } as const
  made.act(set(count, 1), lying, {
    type: 'CONDITIONAL',
    blocks: [{ condition: true, actions: [lying] }]
  })
  graph.updateNode(button.id, {
    interactions: [
      ...button.interactions,
      { id: '7:2', trigger: { type: 'OTHER', kind: 'NO_SUCH_THING' }, actions: [] },
      { id: '7:3', trigger: { type: 'ON_PRESS' }, actions: [{ type: 'BACK' }] }
    ]
  })
  const back = layerNamed(await reopen(graph), 'Button').interactions
  expect(back.map(({ actions }) => actions.map(({ type }) => type))).toEqual([
    ['SET_VARIABLE', 'NONE', 'NONE'],
    ['BACK']
  ])
})
