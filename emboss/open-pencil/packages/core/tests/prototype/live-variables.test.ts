import { describe, expect, test } from 'bun:test'

import {
  SceneGraph,
  type VariableFormulaNode,
  type VariableType,
  type VariableValue
} from '@open-pencil/scene-graph'
import {
  defaultPrototypeTransition,
  type PrototypeAction,
  type PrototypeInteraction
} from '@open-pencil/scene-graph/prototype'
import { parseFormulaValue } from '@open-pencil/scene-graph/variables'
import { expectDefined } from '@open-pencil/test-support/assert'

import { createPrototypePlayer } from '#core/prototype'

/**
 * A 100 × 100 screen with a counter, a bar as wide as the count, and a button at its top left; and
 * a second screen with a bar of its own.
 */
function setup() {
  const graph = new SceneGraph()
  const page = graph.getPages()[0].id
  const numbers = graph.createCollection('Numbers')
  const wide = 'wide'
  graph.addCollection({ ...numbers, modes: [...numbers.modes, { modeId: wide, name: 'Wide' }] })
  const count = graph.createVariable('count', 'FLOAT', numbers.id, 10)
  graph.addVariable({ ...count, valuesByMode: { ...count.valuesByMode, [wide]: 50 } })
  const open = graph.createVariable('open', 'BOOLEAN', numbers.id, false)
  const label = graph.createVariable('label', 'STRING', numbers.id, 'a')
  const screen = (name: string, x: number) => {
    const id = graph.createNode('FRAME', page, { name, x, width: 100, height: 100 }).id
    const bar = graph.createNode('RECTANGLE', id, { name: 'Bar', y: 50, width: 10, height: 10 }).id
    graph.bindVariable(bar, 'width', count.id)
    graph.bindVariable(bar, 'visible', open.id)
    return { id, bar }
  }
  const home = screen('Home', 1000)
  const detail = screen('Detail', 2000)
  graph.updateNode(home.bar, { visible: true })
  const button = graph.createNode('RECTANGLE', home.id, { x: 0, y: 0, width: 20, height: 20 }).id
  const links: string[] = []
  const on = (type: 'ON_CLICK' | 'ON_HOVER', ...actions: PrototypeAction[]) => {
    const node = expectDefined(graph.getNode(button))
    const interaction: PrototypeInteraction = { id: type, trigger: { type }, actions }
    graph.updateNode(button, { interactions: [...node.interactions, interaction] })
  }
  const value = (source: string, type: 'FLOAT' | 'BOOLEAN' | 'STRING'): VariableValue =>
    parseFormulaValue(graph, source, { type, name: 'It' })
  const add = (by: number): PrototypeAction => ({
    type: 'SET_VARIABLE',
    variableId: count.id,
    value: value(`{count} + ${by}`, 'FLOAT')
  })
  const go: PrototypeAction = {
    type: 'NODE',
    targetId: detail.id,
    navigation: 'NAVIGATE',
    transition: { ...defaultPrototypeTransition(), style: 'NONE' }
  }
  const play = () => {
    const player = createPrototypePlayer(graph, home.id, {
      screens: [home.id, detail.id],
      openLink: (url) => links.push(url)
    })
    const click = () => {
      player.pointerDown({ x: 5, y: 5 }, 0)
      return player.pointerUp({ x: 5, y: 5 }, 0)
    }
    /** The bar as the screen on show draws it. */
    const bar = () => {
      const [surface] = player.sceneAt(0).surfaces
      return expectDefined(surface.graph.getNode(surface.id === home.id ? home.bar : detail.bar))
    }
    return { player, click, bar }
  }
  return { graph, numbers, wide, count, open, label, home, detail, on, value, add, go, play, links }
}

describe('variables of a playing prototype', () => {
  test('a click counts on, on every screen, and the document keeps its value', () => {
    const { graph, count, home, on, add, go, play } = setup()
    on('ON_CLICK', add(5), add(5))
    const { player, click, bar } = play()
    expect(click()).toBe('played')
    expect(bar().width).toBe(20)
    click()
    expect(bar().width).toBe(30)
    player.step(1, 0)
    expect(bar().width).toBe(30)
    expect(graph.getNode(home.bar)?.width).toBe(10)
    expect(graph.resolveVariable(count.id)).toBe(10)
    player.restart(0)
    expect(bar().width).toBe(10)
    expect(go.type).toBe('NODE')
  })

  test('an if plays the block that is true once the actions before it have played', () => {
    const { open, on, add, value, go, play, links } = setup()
    on('ON_CLICK', add(10), {
      type: 'CONDITIONAL',
      blocks: [
        { condition: value('{count} >= 40', 'BOOLEAN'), actions: [go] },
        {
          condition: value('{count} == 30', 'BOOLEAN'),
          actions: [{ type: 'SET_VARIABLE', variableId: open.id, value: true }]
        },
        { condition: null, actions: [{ type: 'URL', url: 'https://example.com' }] }
      ]
    })
    const { player, click, bar } = play()
    click()
    expect(links).toEqual(['https://example.com'])
    click()
    expect(bar()).toMatchObject({ visible: true, width: 30 })
    expect(player.screenId).not.toBe(go.type === 'NODE' ? go.targetId : null)
    click()
    expect(player.screenId).toBe(go.type === 'NODE' ? expectDefined(go.targetId) : '')
    expect(bar()).toMatchObject({ visible: true, width: 40 })
  })

  test('an if without a condition plays nothing', () => {
    const { on, go, home, play } = setup()
    on('ON_CLICK', { type: 'CONDITIONAL', blocks: [{ condition: null, actions: [go] }] })
    const { player, click } = play()
    click()
    expect(player.screenId).toBe(home.id)
  })

  test('a mode shows on every screen but where a layer has its own', () => {
    const { graph, numbers, wide, detail, on, add, play } = setup()
    graph.updateNode(detail.id, { variableModes: { [numbers.id]: numbers.defaultModeId } })
    on('ON_CLICK', { type: 'SET_VARIABLE_MODE', collectionId: numbers.id, modeId: wide }, add(1))
    const { player, click, bar } = play()
    click()
    expect(bar().width).toBe(51)
    player.step(1, 0)
    expect(bar().width).toBe(10)
  })

  test('hovering sets a variable once, and leaving keeps it', () => {
    const { on, add, play } = setup()
    on('ON_HOVER', add(5))
    const { player, bar } = play()
    expect(player.pointerMove({ x: 5, y: 5 }, 0)).toBe(true)
    player.pointerMove({ x: 6, y: 6 }, 0)
    expect(bar().width).toBe(15)
    player.pointerMove({ x: 90, y: 90 }, 0)
    expect(bar().width).toBe(15)
  })

  test('a value that fits no variable of its type, or fills memory, is not set', () => {
    const { count, label, on, value, play, home } = setup()
    on(
      'ON_CLICK',
      { type: 'SET_VARIABLE', variableId: count.id, value: 'wide' },
      { type: 'SET_VARIABLE', variableId: count.id, value: value('{count} / 0', 'FLOAT') },
      { type: 'SET_VARIABLE', variableId: label.id, value: value('{label} + {label}', 'STRING') }
    )
    const { player, click, bar } = play()
    for (let times = 0; times < 60; times++) click()
    expect(bar().width).toBe(10)
    const [surface] = player.sceneAt(0).surfaces
    const text = surface.graph.resolveVariableForNode(home.id, label.id)
    expect(String(text).length).toBeLessThanOrEqual(10_000)
  })

  test('a variable set after a link shows in what smart animate moves', () => {
    const { on, add, go, play } = setup()
    if (go.type !== 'NODE') return
    const transition = { ...go.transition, style: 'SMART_ANIMATE' as const, duration: 1 }
    on('ON_CLICK', { ...go, transition }, add(5))
    const { player, click } = play()
    click()
    for (const { graph, id } of player.sceneAt(0.5).surfaces) {
      const bar = graph.getChildren(id).find(({ name }) => name === 'Bar')
      expect(bar?.width).toBe(15)
    }
  })

  test('variables that double one another make no text that fills memory', () => {
    const { graph, numbers, label, on, value, play, home } = setup()
    let last = label
    for (let step = 0; step < 60; step++) {
      const text = `{${last.name}} + {${last.name}}`
      last = graph.createVariable(`t${step}`, 'STRING', numbers.id, value(text, 'STRING'))
    }
    on('ON_CLICK', { type: 'SET_VARIABLE', variableId: label.id, value: { aliasId: last.id } })
    const { player, click } = play()
    click()
    const [surface] = player.sceneAt(0).surfaces
    expect(surface.graph.resolveVariableForNode(home.id, label.id)).toBe('a')
  })

  test('a list no one would make ends early rather than hold up the app', () => {
    const { graph, on, add, go, home, play } = setup()
    for (let index = 0; index < 300; index++)
      graph.createNode('RECTANGLE', home.id, { x: index, y: 80, width: 1, height: 1 })
    on('ON_CLICK', ...Array.from({ length: 20_000 }, (_, index) => (index % 2 ? go : add(1))))
    const { click, bar } = play()
    click()
    expect(bar().width).toBeLessThan(1_100)
    expect(bar().width).toBeGreaterThan(10)
  })

  test('formulas made to take minutes are given up on', () => {
    const { graph, numbers, on, add, play } = setup()
    const doubled = (name: string) => {
      let last = graph.createVariable(`${name}0`, 'STRING', numbers.id, 'x'.repeat(1900)).id
      for (let index = 1; index < 10; index++) {
        const operands = [{ aliasId: last }, { aliasId: last }]
        const twice: VariableValue = {
          expression: 'FORMULA',
          type: 'STRING',
          value: { operator: 'add', operands }
        }
        last = graph.createVariable(`${name}${index}`, 'STRING', numbers.id, twice).id
      }
      return { aliasId: last }
    }
    const same = { operator: 'equal' as const, operands: [doubled('a'), doubled('b')] }
    // Each block has a formula of its own, so no value worked out before helps with the next.
    const slow = (depth: number): VariableFormulaNode =>
      depth === 0 ? same : { operator: 'and', operands: [slow(depth - 1), slow(depth - 1)] }
    const condition: VariableValue = {
      expression: 'FORMULA',
      type: 'BOOLEAN',
      value: { operator: 'not', operands: [slow(9)] }
    }
    const blocks = Array.from({ length: 2_000 }, () => ({ condition, actions: [] }))
    on('ON_CLICK', add(5), { type: 'CONDITIONAL', blocks })
    const { click, bar } = play()
    const start = performance.now()
    click()
    click()
    expect(performance.now() - start).toBeLessThan(10_000)
    expect(bar().width).toBe(15)
  })

  test('a variable of a type unknown here is left as it is', () => {
    const { graph, count, on, add, play } = setup()
    on('ON_CLICK', add(5))
    graph.variables.set(count.id, { ...count, type: 'FOO' as VariableType })
    const { click } = play()
    expect(click).not.toThrow()
  })
})
