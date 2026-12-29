import { expect, test } from 'bun:test'

import { createEditor } from '@open-pencil/core'
import { exportFigFile, parseFigFile } from '@open-pencil/core/io/formats/fig'
import { parseFigBuffer } from '@open-pencil/fig'
import { SceneGraph, type SceneNode } from '@open-pencil/scene-graph'
import { copyStyleRuns } from '@open-pencil/scene-graph/copy'
import { expectDefined } from '@open-pencil/test-support/assert'

import { reconcileVariableLayouts } from '#core/layout/variables'

const face = (node: SceneNode) => [node.fontFamily, node.fontWeight, node.italic, node.fontStyle]

function brandTokens() {
  const graph = new SceneGraph()
  const page = graph.getPages()[0].id
  const tokens = graph.createCollection('Tokens')
  const brand = expectDefined(graph.createMode(tokens.id, 'Brand'), 'mode')
  const family = graph.createVariable('Family', 'STRING', tokens.id, 'Inter')
  family.valuesByMode[brand] = 'Lora'
  const style = graph.createVariable('Style', 'STRING', tokens.id, 'Regular')
  style.valuesByMode[brand] = 'Bold Italic'
  const weight = graph.createVariable('Weight', 'FLOAT', tokens.id, 400)
  weight.valuesByMode[brand] = 700
  const frame = graph.createNode('FRAME', page, { name: 'Frame' })
  return { graph, page, tokens, brand, family, style, weight, frame }
}

test('binding a family shows its value as one step, for every character', () => {
  const { graph, tokens, brand, family, weight, frame } = brandTokens()
  const text = graph.createNode('TEXT', frame.id, {
    text: 'Hello world',
    styleRuns: [
      { start: 0, length: 5, style: { fontFamily: 'Roboto', textDecoration: 'UNDERLINE' } },
      { start: 6, length: 5, style: { boundVariables: { fontWeight: weight.id } } }
    ]
  })
  graph.updateNode(frame.id, { variableModes: { [tokens.id]: brand } })
  reconcileVariableLayouts(graph, { variables: [weight.id] })
  const before = copyStyleRuns(text.styleRuns)
  const editor = createEditor({ graph })

  editor.bindVariable(text.id, 'fontFamily', family.id)

  expect(text.fontFamily).toBe('Lora')
  expect(text.styleRuns.some((run) => run.style.fontFamily === 'Roboto')).toBe(false)
  // Characters with a binding of their own keep it and take the family's beside it.
  expect(text.styleRuns.at(-1)?.style).toMatchObject({
    fontFamily: 'Lora',
    fontWeight: 700,
    boundVariables: { fontWeight: weight.id, fontFamily: family.id }
  })

  editor.undo.undo()
  expect(text.boundVariables).toEqual({})
  expect(text.fontFamily).toBe('Inter')
  expect(text.styleRuns).toEqual(before)
  expect(editor.undo.canUndo).toBe(false)
})

test('a changed variable value and a set mode refit the face, and undo puts it back', () => {
  const { graph, tokens, brand, family, style, frame } = brandTokens()
  const text = graph.createNode('TEXT', frame.id, { text: 'Hello' })
  const editor = createEditor({ graph })
  editor.bindVariable(text.id, 'fontFamily', family.id)
  editor.bindVariable(text.id, 'fontStyle', style.id)

  editor.updateNodeWithUndo(frame.id, { variableModes: { [tokens.id]: brand } }, 'Set mode')
  expect(face(text)).toEqual(['Lora', 700, true, 'Bold Italic'])
  editor.updateVariableValue(family.id, brand, 'Roboto')
  expect(text.fontFamily).toBe('Roboto')

  editor.undo.undo()
  expect(text.fontFamily).toBe('Lora')
  editor.undo.undo()
  expect(text.fontFamily).toBe('Inter')
  expect([text.fontWeight, text.italic]).toEqual([400, false])
})

test('a file keeps bound faces of layers, characters and instance overrides', async () => {
  const { graph, page, tokens, brand, family, style, weight, frame } = brandTokens()
  const editor = createEditor({ graph })
  const byStyle = graph.createNode('TEXT', frame.id, { name: 'By style', text: 'Hello' })
  const byWeight = graph.createNode('TEXT', frame.id, { name: 'By weight', text: 'Hello' })
  const runs = graph.createNode('TEXT', frame.id, {
    name: 'Runs',
    text: 'Hello world',
    styleRuns: [
      {
        start: 0,
        length: 5,
        style: { boundVariables: { fontFamily: family.id, fontWeight: weight.id } }
      },
      { start: 6, length: 5, style: { boundVariables: { fontStyle: style.id } } }
    ]
  })
  editor.bindVariable(byStyle.id, 'fontFamily', family.id)
  editor.bindVariable(byStyle.id, 'fontStyle', style.id)
  editor.bindVariable(byWeight.id, 'fontWeight', weight.id)
  const component = graph.createNode('COMPONENT', page, { name: 'Button' })
  graph.createNode('TEXT', component.id, { name: 'Label', text: 'Buy' })
  const instance = expectDefined(graph.createInstance(component.id, frame.id), 'instance')
  editor.bindVariable(graph.getChildren(instance.id)[0].id, 'fontWeight', weight.id)
  editor.bindVariable(graph.getChildren(instance.id)[0].id, 'fontFamily', family.id)
  editor.updateNodeWithUndo(frame.id, { variableModes: { [tokens.id]: brand } }, 'Set mode')

  const saved = await exportFigFile(graph)
  const entries = (name: string) =>
    parseFigBuffer(saved.slice().buffer)
      .nodeChanges.find((record) => record.name === name)
      ?.parameterConsumptionMap?.entries?.map((entry) => [
        entry.variableField,
        entry.variableData?.resolvedDataType
      ])
  expect(entries('By style')).toEqual([
    ['FONT_FAMILY', 'STRING'],
    ['FONT_STYLE', 'STRING']
  ])
  expect(entries('By weight')).toEqual([['FONT_STYLE', 'FLOAT']])

  const reopened = await parseFigFile(saved.slice().buffer)
  const named = (name: string, parent?: string) =>
    expectDefined(
      [...reopened.getAllNodes()].find(
        (node) => node.name === name && (!parent || node.parentId === parent)
      ),
      name
    )
  expect(named('By style').boundVariables).toEqual({
    fontFamily: family.id,
    fontStyle: style.id
  })
  expect(face(named('By style'))).toEqual(face(byStyle))
  expect(named('By weight').boundVariables).toEqual({ fontWeight: weight.id })
  expect(named('By weight').fontWeight).toBe(700)
  expect(named('Runs').styleRuns.map((run) => run.style.boundVariables)).toEqual(
    runs.styleRuns.map((run) => run.style.boundVariables)
  )
  const placed = expectDefined(
    [...reopened.getAllNodes()].find((node) => node.type === 'INSTANCE'),
    'placed'
  )
  const label = reopened.getChildren(placed.id)[0]
  expect(label.boundVariables).toEqual({ fontWeight: weight.id, fontFamily: family.id })
  expect(face(label)).toEqual(['Lora', 700, false, null])
})

test('an instance read in another mode than its component takes the face of its own mode', async () => {
  const { graph, page, tokens, brand, family, frame } = brandTokens()
  const component = graph.createNode('COMPONENT', page, { name: 'Button' })
  const label = graph.createNode('TEXT', component.id, { name: 'Label', text: 'Buy' })
  const editor = createEditor({ graph })
  editor.bindVariable(label.id, 'fontFamily', family.id)
  editor.updateNodeWithUndo(frame.id, { variableModes: { [tokens.id]: brand } }, 'Set mode')
  editor.graph.createInstance(component.id, frame.id)

  const reopened = await parseFigFile((await exportFigFile(graph)).slice().buffer)
  const labels = [...reopened.getAllNodes()].filter((node) => node.name === 'Label')

  expect(labels.map((node) => node.fontFamily).sort()).toEqual(['Inter', 'Lora'])
})
