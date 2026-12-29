import { describe, expect, test } from 'bun:test'

import { refused } from '#core-tests/helpers/tools'
import * as v from 'valibot'

import { createDocumentGraph } from '@open-pencil/core'
import { FigmaAPI } from '@open-pencil/core/figma-api'
import { keyCodesOf, keyNames } from '@open-pencil/core/prototype'
import type { VariableType, VariableValue } from '@open-pencil/scene-graph'

import { getPrototype, setInteractions, setPrototypeFrames } from '#core/tools/prototype'
import { actionSchema } from '#core/tools/prototype/schema'

type Interaction = Record<string, unknown>

/** Two screens, the first with a button on it, and the API tools run against. */
function screens() {
  const graph = createDocumentGraph('design', 'light')
  const figma = new FigmaAPI(graph)
  const page = figma.currentPage.id
  const home = graph.createNode('FRAME', page, { name: 'Home', width: 200, height: 300 })
  const menu = graph.createNode('FRAME', page, { name: 'Menu', x: 300, width: 100, height: 100 })
  const button = graph.createNode('RECTANGLE', home.id, { name: 'Button', width: 50, height: 20 })
  return { graph, figma, home: home.id, menu: menu.id, button: button.id }
}

const outlineSchema = v.looseObject({
  flows: v.array(
    v.looseObject({ frame: v.string(), name: v.string(), screens: v.array(v.string()) })
  ),
  interactions: v.array(v.looseObject({ layer: v.string(), interactions: v.array(v.unknown()) })),
  frames: v.array(v.unknown())
})
async function outline(figma: FigmaAPI) {
  return v.parse(outlineSchema, await getPrototype.execute(figma, {}))
}

describe('prototype tools', () => {
  test('a link starts a flow, and the outline reads it back as it was given', async () => {
    const { figma, home, menu, button } = screens()
    const link = {
      do: 'NAVIGATE' as const,
      target: menu,
      animation: 'PUSH' as const,
      direction: 'UP' as const,
      duration: 0.5,
      easing: 'EASE_IN'
    }
    expect(
      await setInteractions.execute(figma, {
        layers: [button],
        interactions: [{ actions: [link] }]
      })
    ).toEqual({ layers: [button], flow: home })
    const { flows, interactions } = await outline(figma)
    expect(flows).toEqual([{ frame: home, name: 'Flow 1', screens: [home, menu] }])
    expect(interactions).toMatchObject([
      {
        layer: button,
        interactions: [
          {
            trigger: 'ON_CLICK',
            actions: [{ ...link, targetName: 'Menu', easing: { easing: 'EASE_IN' } }]
          }
        ]
      }
    ])
  })

  test('interactions are replaced, added to, and removed', async () => {
    const { graph, figma, button } = screens()
    const back = { actions: [{ do: 'BACK' as const }] }
    const key = { trigger: 'ON_KEY_DOWN' as const, keys: ['ctrl', 'K'], ...back }
    await setInteractions.execute(figma, { layers: [button], interactions: [back] })
    await setInteractions.execute(figma, { layers: [button], interactions: [key], add: true })
    expect(graph.getNode(button)?.interactions.map(({ trigger }) => trigger)).toEqual([
      { type: 'ON_CLICK' },
      { type: 'ON_KEY_DOWN', keyCodes: [17, 75] }
    ])
    await setInteractions.execute(figma, { layers: [button], interactions: [] })
    expect(graph.getNode(button)?.interactions).toEqual([])
  })

  test('a refused call names the argument and changes nothing', async () => {
    const { graph, figma, home, button } = screens()
    const run = (interaction: Interaction) =>
      setInteractions.execute(figma, { layers: [home, button], interactions: [interaction] })
    expect(await refused(() => run({ actions: [{ do: 'NAVIGATE' }] }))).toEqual({
      error: 'NAVIGATE needs a target, the ID of the layer it goes to'
    })
    expect(await refused(() => run({ actions: [{ do: 'NAVIGATE', target: button }] }))).toEqual({
      error: `NAVIGATE needs a top-level frame as its target; ${button} (Button) is not one`
    })
    expect(
      await refused(() =>
        run({ trigger: 'ON_KEY_DOWN', keys: ['Nope'], actions: [{ do: 'BACK' }] })
      )
    ).toEqual({ error: expect.stringContaining('keys must name the keys') })
    expect(graph.getNode(home)?.interactions).toEqual([])
    expect(graph.getNode(home)?.flowStart).toBeNull()
  })

  test('variables, modes and conditions read back as they were given', async () => {
    const { graph, figma, home, menu, button } = screens()
    const { id: collection } = graph.createCollection('Cart')
    const mode = graph.createMode(collection, 'Large')
    const variable = (name: string, type: VariableType, value: VariableValue) =>
      graph.createVariable(name, type, collection, value).id
    const count = variable('count', 'FLOAT', 1)
    const label = variable('label', 'STRING', 'a')
    const tint = variable('tint', 'COLOR', { r: 1, g: 0, b: 0, a: 1 })
    const time = variable('time', 'TIMING', 0.3)
    const curve = variable('curve', 'EASING', { easing: 'LINEAR' })
    const set = (id: string, given: Interaction) => ({ do: 'SET_VARIABLE', variable: id, ...given })
    const actions = [
      set(count, { formula: '{count} + 1' }),
      set(count, { value: '7' }),
      set(label, { formula: '"Items: " + {count}' }),
      set(tint, { value: '#00FF0080' }),
      set(tint, { formula: '{tint}' }),
      set(time, { value: '0.25s' }),
      set(curve, { value: 'BOUNCY' }),
      set(curve, { value: 'cubic-bezier(0.1, 0.2, 0.3, 0.4)' }),
      { do: 'SET_VARIABLE_MODE', collection, mode },
      {
        do: 'CONDITIONAL',
        blocks: [
          { if: '{count} >= 3', actions: [{ do: 'NAVIGATE', target: menu }] },
          { if: 'not ({count} == 1)', actions: [] },
          { actions: [{ do: 'CONDITIONAL', blocks: [{ if: 'true', actions: [{ do: 'BACK' }] }] }] }
        ]
      }
    ]
    // The link inside the conditional starts a flow, as any other does.
    const run = (list: unknown[]) =>
      setInteractions.execute(figma, {
        layers: [button],
        interactions: [{ actions: v.parse(v.array(actionSchema), list) }]
      })
    expect(await run(actions)).toEqual({ layers: [button], flow: home })
    const { interactions } = await outline(figma)
    expect(interactions).toMatchObject([{ interactions: [{ actions }] }])

    const wrong: [Interaction, string][] = [
      [set(count, {}), 'exactly one of value or formula'],
      [set('9:9', { value: '1' }), 'Variable "9:9" not found'],
      [set(count, { value: 'many' }), 'is not a number'],
      [set(count, { formula: '{label}' }), 'count holds a number'],
      [set(count, { formula: '{gone} + 1' }), 'No variable named gone'],
      [{ do: 'SET_VARIABLE_MODE', collection, mode: '9:9' }, 'has no mode "9:9"; its modes:'],
      [{ do: 'CONDITIONAL' }, 'needs blocks'],
      [{ do: 'CONDITIONAL', blocks: [{ actions: [] }] }, 'the else'],
      [{ do: 'CONDITIONAL', blocks: [{ if: '{count}', actions: [] }] }, 'true or false']
    ]
    for (const [action, error] of wrong)
      expect(await refused(() => run([action]))).toEqual({ error: expect.stringContaining(error) })
    expect((await outline(figma)).interactions).toEqual(interactions)
  })

  test('frames take flows, scrolling, and overlay settings', async () => {
    const { graph, figma, home, menu, button } = screens()
    await setPrototypeFrames.execute(figma, {
      layers: [home],
      flow: { name: 'Sign in' },
      scroll: 'VERTICAL'
    })
    await setPrototypeFrames.execute(figma, { layers: [button], whenParentScrolls: 'FIXED' })
    await setPrototypeFrames.execute(figma, {
      layers: [menu],
      overlay: { position: 'BOTTOM_CENTER', background: '#00000080' }
    })
    const { flows, frames } = await outline(figma)
    expect(flows).toEqual([{ frame: home, name: 'Sign in', screens: [home] }])
    expect(frames).toEqual([
      { id: home, name: 'Home', scroll: 'VERTICAL' },
      { id: button, name: 'Button', whenParentScrolls: 'FIXED' },
      {
        id: menu,
        name: 'Menu',
        overlay: { position: 'BOTTOM_CENTER', closeOnClickOutside: false, background: '#00000080' }
      }
    ])
    await setPrototypeFrames.execute(figma, { layers: [home], flow: null })
    expect(graph.getNode(home)?.flowStart).toBeNull()
  })

  test('the page takes a device by its name or size, and reads it back', async () => {
    const { graph, figma, home } = screens()
    const device = () => graph.getNode(figma.currentPage.id)?.prototypeDevice
    const read = async () =>
      v.parse(v.looseObject({ device: v.unknown() }), {
        device: undefined,
        ...((await getPrototype.execute(figma, {})) as object)
      }).device
    const set = (spec: Parameters<typeof setPrototypeFrames.execute>[1]) =>
      setPrototypeFrames.execute(figma, spec)
    expect(await read()).toBeUndefined()
    expect(await set({ device: { preset: 'iPhone 16', turned: true } })).toEqual({ layers: [] })
    expect(device()).toEqual({
      type: 'PRESET',
      size: { width: 393, height: 852 },
      presetIdentifier: 'iphone-16',
      rotation: 'CCW_90'
    })
    expect(await read()).toEqual({ preset: 'iPhone 16', turned: true })
    await set({ layers: [home], scroll: 'VERTICAL', device: { width: 300, height: 500 } })
    expect(await read()).toEqual({ width: 300, height: 500 })
    expect(graph.getNode(home)?.scrollDirection).toBe('VERTICAL')
    expect(await refused(() => set({ device: { preset: 'Toaster' } }))).toEqual({
      error: expect.stringContaining('No device is called "Toaster"')
    })
    expect(await refused(() => set({ device: { width: 300 } }))).toHaveProperty('error')
    expect(await refused(() => set({ scroll: 'BOTH' }))).toEqual({
      error: 'layers must name the frames or layers to set'
    })
    await set({ device: { preset: 'PRESENTATION' } })
    expect(await read()).toEqual({ preset: 'PRESENTATION' })
    await set({ device: null })
    expect(device()).toBeNull()
  })

  test('the page takes a colour around its prototypes, and reads it back', async () => {
    const { graph, figma, home } = screens()
    const page = () => graph.getNode(figma.currentPage.id)
    const set = (spec: Parameters<typeof setPrototypeFrames.execute>[1]) =>
      setPrototypeFrames.execute(figma, spec)
    expect(await getPrototype.execute(figma, {})).not.toHaveProperty('background')
    expect(await set({ background: '#FF000080' })).toEqual({ layers: [] })
    expect(page()?.prototypeBackground).toMatchObject({ r: 1, g: 0, b: 0 })
    expect(await getPrototype.execute(figma, {})).toMatchObject({ background: '#FF000080' })
    await set({
      layers: [home],
      scroll: 'BOTH',
      device: { preset: 'iPhone 16' },
      background: '#fff'
    })
    expect(await getPrototype.execute(figma, {})).toMatchObject({
      device: { preset: 'iPhone 16' },
      background: expect.stringMatching(/^#FFFFFF/i)
    })
    expect(await refused(() => set({ device: null, background: 'mud' }))).toEqual({
      error: expect.stringContaining('"mud"')
    })
    // A refused call changes nothing.
    expect(page()?.prototypeDevice).not.toBeNull()
    await set({ background: null })
    expect(page()?.prototypeBackground).toBeNull()
  })

  test('an interaction set on a layer inside an instance is its own override', async () => {
    const { graph, figma, home, menu } = screens()
    const page = figma.currentPage.id
    const component = graph.createNode('COMPONENT', page, { name: 'Card', width: 50, height: 50 })
    graph.createNode('RECTANGLE', component.id, { name: 'Inner', width: 10, height: 10 })
    const instance = graph.createInstance(component.id, home)
    const [inner] = graph.getChildren(instance?.id ?? '')
    await setInteractions.execute(figma, {
      layers: [inner.id],
      interactions: [{ actions: [{ do: 'NAVIGATE', target: menu }] }]
    })
    graph.syncInstances(component.id)
    expect(graph.getNode(inner.id)?.interactions).toHaveLength(1)
  })

  test('keys go by the names on their caps and in browsers', () => {
    expect(keyCodesOf(['Ctrl', 'k'])).toEqual([17, 75])
    expect(keyCodesOf(['Escape'])).toEqual([27])
    expect(keyCodesOf(['ArrowLeft'])).toEqual(keyCodesOf(['←']))
    expect(keyCodesOf(['F5', '1'])).toEqual([116, 49])
    expect(keyCodesOf(['Hyper'])).toBeNull()
    expect(keyCodesOf([])).toBeNull()
    expect(keyNames(keyCodesOf(['pagedown']) ?? [])).toEqual(['Page Down'])
  })
})
