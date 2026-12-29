import { describe, expect, test } from 'bun:test'

import { SceneGraph, type SceneNode } from '@open-pencil/scene-graph'
import { createDefaultSourceMetadata } from '@open-pencil/scene-graph/node-defaults'
import { reconcileVariableBindings } from '@open-pencil/scene-graph/variables'
import { expectDefined } from '@open-pencil/test-support/assert'

const FACE = ['fontFamily', 'fontWeight', 'italic', 'fontStyle'] as const

const face = (node: SceneNode) => FACE.map((field) => node[field])

/** A frame with a Brand mode, and the variables a face binds: `Lora`, `Bold Italic`, 700 there. */
function brandTokens() {
  const graph = new SceneGraph()
  const page = graph.getPages()[0].id
  const tokens = graph.createCollection('Tokens')
  const brand = expectDefined(graph.createMode(tokens.id, 'Brand'), 'mode')
  const variable = (
    name: string,
    type: 'STRING' | 'FLOAT',
    base: string | number,
    other: string | number
  ) => {
    const made = graph.createVariable(name, type, tokens.id, base)
    made.valuesByMode[brand] = other
    return made
  }
  const family = variable('Family', 'STRING', 'Inter', 'Lora')
  const style = variable('Style', 'STRING', 'Regular', 'Bold Italic')
  const weight = variable('Weight', 'FLOAT', 400, 700)
  const frame = graph.createNode('FRAME', page, {})
  const toBrand = () => {
    graph.updateNode(frame.id, { variableModes: { [tokens.id]: brand } })
    reconcileVariableBindings(graph, { subtrees: [frame.id] })
  }
  return { graph, page, tokens, brand, frame, family, style, weight, toBrand }
}

describe('a face bound to variables', () => {
  test('takes the family its mode names and keeps the weight', () => {
    const { graph, frame, family, toBrand } = brandTokens()
    const text = graph.createNode('TEXT', frame.id, { text: 'Hi', fontWeight: 600 })
    graph.bindVariable(text.id, 'fontFamily', family.id)

    toBrand()

    expect(face(text)).toEqual(['Lora', 600, false, null])
  })

  test('a named face gives way to its weight in another family, unless its style is bound', () => {
    const { graph, tokens, brand, frame, family, toBrand } = brandTokens()
    const book = graph.createVariable('Book', 'STRING', tokens.id, 'Book')
    book.valuesByMode[brand] = 'Book'
    const named = { text: 'Hi', fontStyle: 'Book', fontWeight: 450 }
    const loose = graph.createNode('TEXT', frame.id, named)
    const bound = graph.createNode('TEXT', frame.id, named)
    graph.bindVariable(loose.id, 'fontFamily', family.id)
    graph.bindVariable(bound.id, 'fontFamily', family.id)
    graph.bindVariable(bound.id, 'fontStyle', book.id)

    toBrand()

    expect(face(loose)).toEqual(['Lora', 450, false, null])
    expect(face(bound)).toEqual(['Lora', 450, false, 'Book'])
  })

  test('takes a style by its name, and a weight that leaves the slant', () => {
    const { graph, frame, style, weight, toBrand } = brandTokens()
    const byStyle = graph.createNode('TEXT', frame.id, { text: 'Hi' })
    const byWeight = graph.createNode('TEXT', frame.id, { text: 'Hi', italic: true })
    graph.bindVariable(byStyle.id, 'fontStyle', style.id)
    graph.bindVariable(byWeight.id, 'fontWeight', weight.id)

    toBrand()

    expect(face(byStyle)).toEqual(['Inter', 700, true, 'Bold Italic'])
    expect(face(byWeight)).toEqual(['Inter', 700, true, null])
    // Resolved again, nothing moves.
    expect(reconcileVariableBindings(graph, { subtrees: [frame.id] })).toEqual([])
  })

  test('a blank name leaves the text in its face', () => {
    const { graph, brand, frame, family, toBrand } = brandTokens()
    family.valuesByMode[brand] = '  '
    const text = graph.createNode('TEXT', frame.id, { text: 'Hi' })
    graph.bindVariable(text.id, 'fontFamily', family.id)

    toBrand()

    expect(text.fontFamily).toBe('Inter')
  })

  test('characters follow their own binding while the text keeps its face', () => {
    const { graph, frame, family, weight, toBrand } = brandTokens()
    const text = graph.createNode('TEXT', frame.id, {
      text: 'Hello world',
      styleRuns: [
        {
          start: 6,
          length: 5,
          style: { boundVariables: { fontFamily: family.id, fontWeight: weight.id } }
        }
      ]
    })

    toBrand()

    expect(face(text)).toEqual(['Inter', 400, false, null])
    expect(text.styleRuns[0].style).toMatchObject({ fontFamily: 'Lora', fontWeight: 700 })
  })

  test('a text style that binds its face gives it to what uses it, in its own mode', () => {
    const { graph, page, frame, family, style, toBrand } = brandTokens()
    const shared = graph.createNodeWithId('style:body', 'TEXT', page, {
      sharedStyleType: 'TEXT',
      internalOnly: true,
      source: { ...createDefaultSourceMetadata(), id: 'style:body' }
    })
    graph.bindVariable(shared.id, 'fontFamily', family.id)
    graph.bindVariable(shared.id, 'fontStyle', style.id)
    const text = graph.createNode('TEXT', frame.id, { text: 'Hi', textStyleId: 'style:body' })
    const outside = graph.createNode('TEXT', page, { text: 'Hi', textStyleId: 'style:body' })

    toBrand()

    expect(face(text)).toEqual(['Lora', 700, true, 'Bold Italic'])
    expect(outside.fontFamily).toBe('Inter')
  })
})

describe('a bound face in an instance', () => {
  function instanceInBrand() {
    const tokens = brandTokens()
    const { graph, page, frame, family, style } = tokens
    const component = graph.createNode('COMPONENT', page, {})
    const source = graph.createNode('TEXT', component.id, { text: 'Hi' })
    const instance = expectDefined(graph.createInstance(component.id, frame.id), 'instance')
    const copy = () => graph.getChildren(instance.id)[0]
    const sync = () => graph.syncInstances(component.id)
    return { ...tokens, component, source, instance, copy, sync, family, style }
  }

  test('a binding added to the component reaches a copy in the mode the copy sits in', () => {
    const { graph, source, copy, sync, family, style, toBrand } = instanceInBrand()
    toBrand()

    graph.bindVariable(source.id, 'fontFamily', family.id)
    graph.bindVariable(source.id, 'fontStyle', style.id)
    sync()

    expect(face(copy())).toEqual(['Lora', 700, true, 'Bold Italic'])
    expect(source.fontFamily).toBe('Inter')
  })

  test('a component edit synced over a bound face keeps the mode of the copy', () => {
    const { graph, source, copy, sync, family, toBrand } = instanceInBrand()
    graph.bindVariable(source.id, 'fontFamily', family.id)
    sync()
    toBrand()

    graph.updateNode(source.id, { text: 'Changed', fontWeight: 700 })
    sync()

    expect(copy().text).toBe('Changed')
    expect(face(copy())).toEqual(['Lora', 700, false, null])
  })

  test('a new instance placed in another mode takes that face', () => {
    const { graph, source, component, frame, family, toBrand } = instanceInBrand()
    graph.bindVariable(source.id, 'fontFamily', family.id)
    toBrand()

    const placed = expectDefined(graph.createInstance(component.id, frame.id), 'instance')
    reconcileVariableBindings(graph, { subtrees: [placed.id] })
    graph.syncInstances(component.id)

    expect(graph.getChildren(placed.id)[0].fontFamily).toBe('Lora')
  })
})
