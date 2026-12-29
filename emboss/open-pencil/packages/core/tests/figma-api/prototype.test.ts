import { describe, expect, test } from 'bun:test'

import type {
  Action,
  ExpressionFunction,
  Reaction,
  VariableData
} from '@figma/plugin-typings/plugin-api-standalone'

import { createDocumentGraph } from '@open-pencil/core'
import { FigmaAPI } from '@open-pencil/core/figma-api'

function screens() {
  const graph = createDocumentGraph('design', 'light')
  const figma = new FigmaAPI(graph)
  const home = figma.createFrame()
  const detail = figma.createFrame()
  const button = figma.createRectangle()
  home.appendChild(button)
  return { graph, figma, home, detail, button }
}

function link(destinationId: string): Reaction {
  return {
    trigger: { type: 'ON_CLICK' },
    actions: [
      {
        type: 'NODE',
        destinationId,
        navigation: 'NAVIGATE',
        transition: {
          type: 'PUSH',
          direction: 'LEFT',
          matchLayers: false,
          easing: { type: 'EASE_OUT' },
          duration: 0.3
        }
      }
    ]
  }
}

describe('prototyping in the plugin API', () => {
  test('reactions set by a script read back as Figma words them', async () => {
    const { graph, detail, button } = screens()
    await button.setReactionsAsync([link(detail.id)])
    expect(graph.getNode(button.id)?.interactions).toMatchObject([
      { trigger: { type: 'ON_CLICK' }, actions: [{ transition: { style: 'PUSH_FROM_RIGHT' } }] }
    ])
    const [reaction] = button.reactions
    expect(reaction).toMatchObject(link(detail.id))
    expect(reaction.action).toEqual(reaction.actions?.[0])

    // Read, change one thing, set back, as Figma's guide does.
    button.reactions = [{ ...reaction, trigger: { type: 'AFTER_TIMEOUT', timeout: 0.8 } }]
    expect(button.reactions[0]).toEqual({
      ...reaction,
      trigger: { type: 'AFTER_TIMEOUT', timeout: 0.8 }
    })
  })

  test('an action this model does not play survives being set back, and cannot be made', () => {
    const { graph, button } = screens()
    const video = { type: 'OTHER' as const, kind: 'UPDATE_MEDIA_RUNTIME', data: { action: 1 } }
    graph.updateNode(button.id, {
      interactions: [
        { id: 'a', trigger: { type: 'ON_CLICK' }, actions: [{ type: 'NONE' as const }, video] }
      ]
    })
    button.reactions = [{ ...button.reactions[0], trigger: { type: 'ON_PRESS' } }]
    expect(graph.getNode(button.id)?.interactions).toEqual([
      { id: 'a', trigger: { type: 'ON_PRESS' }, actions: [video] }
    ])
    expect(() => {
      button.reactions = [
        {
          trigger: { type: 'ON_CLICK' },
          actions: [
            { type: 'UPDATE_MEDIA_RUNTIME', destinationId: button.id, mediaAction: 'PAUSE' },
            { type: 'BACK' }
          ]
        }
      ]
    }).toThrow('cannot set UPDATE_MEDIA_RUNTIME actions yet')
  })

  test('a destination that does not exist is refused', () => {
    const { button } = screens()
    expect(() => {
      button.reactions = [link('9:99')]
    }).toThrow('Destination node 9:99 does not exist')
    expect(button.reactions).toEqual([])
  })

  test('pages list their flows, and frames take overflowDirection', () => {
    const { graph, figma, home, button } = screens()
    graph.updateNode(home.id, { flowStart: { name: 'Flow 1', description: '' } })
    expect(figma.currentPage.flowStartingPoints).toEqual([{ nodeId: home.id, name: 'Flow 1' }])
    home.overflowDirection = 'VERTICAL'
    expect(graph.getNode(home.id)?.scrollDirection).toBe('VERTICAL')
    expect('overflowDirection' in button).toBe(false)
    expect('reactions' in figma.currentPage).toBe(false)
  })
})

/** A number, a text and a switch, in a collection of two modes. */
function withVariables() {
  const setup = screens()
  const { graph } = setup
  const collection = graph.createCollection('Numbers')
  const wide = graph.createMode(collection.id, 'Wide') ?? ''
  const count = graph.createVariable('count', 'FLOAT', collection.id, 1)
  const label = graph.createVariable('label', 'STRING', collection.id, 'a')
  const open = graph.createVariable('open', 'BOOLEAN', collection.id, false)
  const tint = graph.createVariable('tint', 'COLOR', collection.id, { r: 1, g: 0, b: 0, a: 1 })
  const stored = () => graph.getNode(setup.button.id)?.interactions[0]?.actions ?? []
  const set = (...actions: Action[]) => {
    setup.button.reactions = [{ trigger: { type: 'ON_CLICK' }, actions }]
  }
  return { ...setup, collection, wide, count, label, open, tint, stored, set }
}

const alias = (id: string): VariableData => ({
  type: 'VARIABLE_ALIAS',
  value: { type: 'VARIABLE_ALIAS', id }
})
const call = (name: ExpressionFunction, ...expressionArguments: VariableData[]): VariableData => ({
  type: 'EXPRESSION',
  value: { expressionFunction: name, expressionArguments }
})
const number = (value: number): VariableData => ({ type: 'FLOAT', resolvedType: 'FLOAT', value })

describe('variables and conditions in the plugin API', () => {
  test('actions set by a script read back as Figma words them', () => {
    const { button, detail, collection, wide, count, open, stored, set } = withVariables()
    const more = { ...call('ADDITION', alias(count.id), number(1)), resolvedType: 'FLOAT' as const }
    const actions: Action[] = [
      { type: 'SET_VARIABLE', variableId: count.id, variableValue: more },
      { type: 'SET_VARIABLE_MODE', variableCollectionId: collection.id, variableModeId: wide },
      {
        type: 'CONDITIONAL',
        conditionalBlocks: [
          {
            condition: call(
              'AND',
              alias(open.id),
              call('GREATER_THAN', alias(count.id), number(3))
            ),
            actions: [{ type: 'BACK' }]
          },
          { actions: [link(detail.id).actions?.[0] ?? { type: 'CLOSE' }] }
        ]
      }
    ]
    set(...actions)
    expect(stored()).toMatchObject([
      {
        variableId: count.id,
        value: {
          expression: 'FORMULA',
          type: 'FLOAT',
          value: { operator: 'add', operands: [{ aliasId: count.id }, 1] }
        }
      },
      { collectionId: collection.id, modeId: wide },
      {
        blocks: [
          { condition: { type: 'BOOLEAN' }, actions: [{ type: 'BACK' }] },
          { condition: null, actions: [{ targetId: detail.id }] }
        ]
      }
    ])
    expect(button.reactions[0].actions).toMatchObject(actions)

    const before = structuredClone(stored())
    button.reactions = structuredClone([...button.reactions])
    expect(stored()).toEqual(before)
  })

  test('each type of variable takes its own values', () => {
    const { count, label, open, tint, stored, set } = withVariables()
    const setting = (variableId: string, variableValue?: VariableData): Action => ({
      type: 'SET_VARIABLE',
      variableId,
      variableValue
    })
    const color = { r: 0, g: 0, b: 1, a: 0.5 }
    const joined = call('ADDITION', { value: 'Total: ' }, alias(count.id))
    set(
      setting(count.id, { value: 4 }),
      setting(label.id, joined),
      setting(open.id, call('NOT', alias(open.id))),
      setting(tint.id, { value: color }),
      setting(tint.id, { value: { color: { type: 'VARIABLE_ALIAS', id: tint.id }, opacity: 50 } }),
      { type: 'SET_VARIABLE', variableId: null }
    )
    expect(stored()).toMatchObject([
      { value: 4 },
      { value: { type: 'STRING' } },
      { value: { type: 'BOOLEAN' } },
      { value: color },
      { value: { expression: 'COMPOSE_COLOR', opacity: 50 } },
      { variableId: null, value: null }
    ])
    const wrong: [string, VariableData][] = [
      [count.id, { value: 'four' }],
      [count.id, { value: Number.NaN }],
      [count.id, alias(label.id)],
      [count.id, call('NOT', alias(open.id))],
      [count.id, call('ADDITION', number(1))],
      [open.id, call('GREATER_THAN', alias(label.id), number(1))]
    ]
    const kept = structuredClone(stored())
    for (const [id, value] of wrong) expect(() => set(setting(id, value))).toThrow('set_reactions')
    expect(() => set(setting(count.id, alias('9:9')))).toThrow('Variable 9:9 does not exist')
    expect(() => set(setting('9:9', number(1)))).toThrow('Variable 9:9 does not exist')
    expect(() => set(setting(count.id, call('VAR_MODE_LOOKUP')))).toThrow('VAR_MODE_LOOKUP')
    expect(stored()).toEqual(kept)
  })

  test('an expression a file has that Emboss does not know stays when set back', () => {
    const { graph, button, count } = withVariables()
    const value = {
      expression: 'UNSUPPORTED' as const,
      function: 'VAR_MODE_LOOKUP',
      value: { value: { deep: 1 } },
      references: [],
      modes: []
    }
    const actions = [{ type: 'SET_VARIABLE' as const, variableId: count.id, value }]
    graph.updateNode(button.id, {
      interactions: [{ id: 'a', trigger: { type: 'ON_CLICK' }, actions }]
    })
    expect(button.reactions[0].actions).toMatchObject([
      { variableValue: { value: { expressionFunction: 'VAR_MODE_LOOKUP' } } }
    ])
    button.reactions = [{ ...button.reactions[0], trigger: { type: 'ON_PRESS' } }]
    expect(graph.getNode(button.id)?.interactions).toEqual([
      { id: 'a', trigger: { type: 'ON_PRESS' }, actions }
    ])
  })

  test('a mode of another collection, and a nest without end, are refused', () => {
    const { graph, collection, stored, set } = withVariables()
    const other = graph.createCollection('Other')
    expect(() =>
      set({
        type: 'SET_VARIABLE_MODE',
        variableCollectionId: collection.id,
        variableModeId: other.defaultModeId
      })
    ).toThrow("is not one of the collection's")
    const actions: Action[] = []
    const endless: Action = { type: 'CONDITIONAL', conditionalBlocks: [{ actions }] }
    actions.push(endless)
    expect(() => set(endless)).toThrow('nested more than')
    expect(stored()).toEqual([])
  })
})
