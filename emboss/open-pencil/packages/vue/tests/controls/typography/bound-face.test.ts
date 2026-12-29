import { expect, test } from 'bun:test'

import { computed } from 'vue'

import { createEditor } from '@open-pencil/core'
import type { SceneNode } from '@open-pencil/scene-graph'

import { createOpenPencilBindingProvider } from '#vue/controls/binding-provider/open-pencil'
import { createTypographyActions } from '#vue/controls/typography/actions'

function boundText() {
  const editor = createEditor()
  const graph = editor.graph
  const tokens = graph.createCollection('Tokens')
  const family = graph.createVariable('Family', 'STRING', tokens.id, 'Lora')
  const weight = graph.createVariable('Weight', 'FLOAT', tokens.id, 700)
  const style = graph.createVariable('Style', 'STRING', tokens.id, 'Medium')
  const gap = graph.createVariable('Gap', 'FLOAT', tokens.id, 8)
  gap.scopes = ['GAP']
  const text = graph.createNode('TEXT', editor.state.currentPageId, { text: 'Hello' })
  const actions = createTypographyActions({
    editor,
    nodes: computed<SceneNode[]>(() => [text]),
    activeFormatting: computed(() => []),
    supports: () => true,
    options: { fontLoader: { load: () => Promise.resolve() } }
  })
  const face = createOpenPencilBindingProvider<string | number>(editor, {
    types: ['STRING', 'FLOAT'],
    scopes: ['FONT_STYLE'],
    paths: { STRING: 'fontStyle', FLOAT: 'fontWeight' },
    resolve: (_editor, id) => graph.resolveVariable(id) as string | number
  })
  return { editor, graph, family, weight, style, text, actions, face }
}

test('a font picked by hand detaches the family and keeps the bound weight, as one step', async () => {
  const { editor, family, weight, text, actions } = boundText()
  editor.bindVariable(text.id, 'fontFamily', family.id)
  editor.bindVariable(text.id, 'fontWeight', weight.id)

  await actions.setFamily('Roboto')
  expect(text.fontFamily).toBe('Roboto')
  expect(text.boundVariables).toEqual({ fontWeight: weight.id })

  await actions.setWeight(500)
  expect([text.fontWeight, text.boundVariables]).toEqual([500, {}])

  editor.undo.undo()
  editor.undo.undo()
  expect([text.fontFamily, text.fontWeight]).toEqual(['Lora', 700])
  expect(text.boundVariables).toEqual({ fontFamily: family.id, fontWeight: weight.id })
})

test('the face control binds a style by name or a weight by number, one at a time', () => {
  const { weight, style, text, face } = boundText()
  const target = { nodeId: text.id, path: 'fontStyle' }
  expect(face.listVariables().map((variable) => variable.name)).toEqual([
    'Family',
    'Weight',
    'Style'
  ])

  face.bind(target, weight.id)
  expect([text.fontWeight, face.getState([target])]).toEqual([700, 'bound'])
  expect(face.getBound(target)?.id).toBe(weight.id)

  face.bind(target, style.id)
  expect(text.boundVariables).toEqual({ fontStyle: style.id })
  expect(text.fontWeight).toBe(500)

  face.unbind(target)
  expect([text.boundVariables, face.getState([target])]).toEqual([{}, 'unbound'])
})
