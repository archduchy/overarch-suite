import { describe, expect, test } from 'bun:test'

import { SceneGraph } from '@open-pencil/scene-graph'
import {
  actionAt,
  defaultPrototypeTransition,
  linkTargets,
  mapLinkTargets,
  mapPrototypeVariables,
  MAX_ACTION_DEPTH,
  pageLinks,
  prototypeCollectionIds,
  prototypeVariableIds,
  type PrototypeAction,
  type PrototypeInteraction
} from '@open-pencil/scene-graph/prototype'
import { layerDependencies } from '@open-pencil/scene-graph/transfer'

const link = (targetId: string): PrototypeAction => ({
  type: 'NODE',
  targetId,
  navigation: 'NAVIGATE',
  transition: defaultPrototypeTransition()
})
const more: PrototypeAction = {
  type: 'SET_VARIABLE',
  variableId: 'count',
  value: {
    expression: 'FORMULA',
    type: 'FLOAT',
    value: { operator: 'add', operands: [{ aliasId: 'step' }, 1] }
  }
}
const branch = (...actions: PrototypeAction[]): PrototypeAction => ({
  type: 'CONDITIONAL',
  blocks: [
    { condition: { aliasId: 'ready' }, actions },
    { condition: null, actions: [] }
  ]
})
const does = (...actions: PrototypeAction[]): PrototypeInteraction[] => [
  { id: '1', trigger: { type: 'ON_CLICK' }, actions }
]

describe('actions inside conditionals', () => {
  test('their links are links of the layer, drawn from where they are', () => {
    const graph = new SceneGraph()
    const page = graph.getPages()[0].id
    const home = graph.createNode('FRAME', page, { name: 'Home' })
    const detail = graph.createNode('FRAME', page, { name: 'Detail' })
    const actions = [more, branch(more, link(detail.id))]
    graph.updateNode(home.id, { interactions: does(...actions) })
    expect(linkTargets(home)).toEqual([detail.id])
    const [drawn] = pageLinks(graph, page)
    expect(drawn.action).toEqual([1, 0, 1])
    expect(actionAt(actions, drawn.action)).toMatchObject({ targetId: detail.id })
    graph.renameNodes(new Map([[detail.id, '7:7']]))
    expect(linkTargets(home)).toEqual(['7:7'])
  })

  test('renaming nothing gives the same list', () => {
    const interactions = does(branch(branch(link('1:1'))))
    expect(mapLinkTargets(interactions, (id) => id)).toBe(interactions)
    expect(linkTargets({ interactions: mapLinkTargets(interactions, () => null) })).toEqual([])
  })

  test('ones nested too deep are left alone', () => {
    let action = link('1:1')
    for (let depth = 0; depth < MAX_ACTION_DEPTH + 4; depth++) action = branch(action)
    expect(linkTargets({ interactions: does(action) })).toEqual([])
  })
})

describe('variables of actions', () => {
  const mode: PrototypeAction = {
    type: 'SET_VARIABLE_MODE',
    collectionId: 'theme',
    modeId: 'dark'
  }

  test('are those they set, compute with, and choose by', () => {
    const interactions = does(branch(more), mode)
    expect(prototypeVariableIds({ interactions })).toEqual(['ready', 'count', 'step'])
    expect(prototypeCollectionIds({ interactions })).toEqual(['theme'])
  })

  test('are renamed, and one without a new name keeps its own', () => {
    const names = new Map([
      ['count', 'c2'],
      ['step', 's2'],
      ['theme', 't2'],
      ['dark', 'd2']
    ])
    const name = (id: string) => names.get(id)
    const [{ actions }] = mapPrototypeVariables(does(branch(more), mode), {
      variable: name,
      collection: name,
      mode: name
    })
    expect(prototypeVariableIds({ interactions: does(...actions) })).toEqual(['ready', 'c2', 's2'])
    expect(actions[1]).toEqual({ type: 'SET_VARIABLE_MODE', collectionId: 't2', modeId: 'd2' })
  })

  test('go along to another document with the layer', () => {
    const graph = new SceneGraph()
    const page = graph.getPages()[0].id
    const collection = graph.createCollection('Counts')
    const theme = graph.createCollection('Theme')
    const count = graph.createVariable('count', 'FLOAT', collection.id, 1)
    const button = graph.createNode('RECTANGLE', page, {
      interactions: does(branch({ type: 'SET_VARIABLE', variableId: count.id, value: 2 }), {
        type: 'SET_VARIABLE_MODE',
        collectionId: theme.id,
        modeId: theme.defaultModeId
      })
    })
    const { variables, collections } = layerDependencies(graph, [button])
    expect([...variables]).toContain(count.id)
    expect([...collections].sort()).toEqual([collection.id, theme.id].sort())
  })
})
