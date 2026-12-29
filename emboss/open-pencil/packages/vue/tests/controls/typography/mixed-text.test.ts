import { afterEach, expect, test } from 'bun:test'

import { createApp, effectScope, reactive, type EffectScope } from 'vue'

import { createDefaultEditorState, createEditor } from '@open-pencil/core'
import { getStyleAt } from '@open-pencil/core/text'
import { SceneGraph } from '@open-pencil/scene-graph'
import { expectDefined } from '@open-pencil/test-support/assert'

import { MIXED } from '#vue/controls/node-props/use'
import { createTypographyActions, createTypographyState } from '#vue/controls/typography/actions'
import { EDITOR_KEY } from '#vue/editor/context'

const scopes: EffectScope[] = []
afterEach(() => scopes.splice(0).forEach((scope) => scope.stop()))

function mixedText() {
  const scope = effectScope()
  scopes.push(scope)
  const graph = new SceneGraph()
  const editor = createEditor({
    graph,
    state: reactive(createDefaultEditorState(graph.getPages()[0].id))
  })
  const { id } = editor.graph.createNode('TEXT', editor.state.currentPageId, {
    text: 'one two',
    fontFamily: 'Inter',
    styleRuns: [
      {
        start: 0,
        length: 3,
        style: { fontWeight: 700, fontSize: 32, letterSpacing: { value: 2, unit: 'PIXELS' } }
      }
    ]
  })
  editor.select([id])
  const app = createApp({})
  app.provide(EDITOR_KEY, editor)
  const state = expectDefined(
    app.runWithContext(() => scope.run(() => createTypographyState(editor))),
    'typography'
  )
  const actions = createTypographyActions({
    editor,
    nodes: state.nodes,
    activeFormatting: state.activeFormatting,
    supports: () => true,
    options: { fontLoader: { load: () => Promise.resolve() } }
  })
  return { editor, state, actions, node: () => expectDefined(editor.graph.getNode(id), 'text') }
}

test('the panel shows what the characters of one text differ in as mixed', () => {
  const { state } = mixedText()
  expect([state.merged('fontSize'), state.faceName.value]).toEqual([MIXED, MIXED])
  expect(state.merged('fontFamily')).toBe('Inter')
  expect(state.mixedFields.value.has('letterSpacing')).toBe(true)
  expect(state.activeFormatting.value).toEqual([])
})

test('bold on a partly bold text makes all of it bold, then none, one step each', async () => {
  const { editor, state, actions, node } = mixedText()
  actions.toggleBold()
  await Bun.sleep(0)
  expect([node().fontWeight, getStyleAt(node().styleRuns, 0).fontWeight]).toEqual([700, undefined])
  expect(state.activeFormatting.value).toEqual(['bold'])
  actions.toggleBold()
  await Bun.sleep(0)
  expect(node().fontWeight).toBe(400)

  editor.undoAction()
  editor.undoAction()
  expect([node().fontWeight, getStyleAt(node().styleRuns, 0).fontWeight]).toEqual([400, 700])
})

test('a size typed over a mixed text sets every character, and undo brings each back', () => {
  const { editor, actions, node } = mixedText()
  actions.updateProp('fontSize', 20)
  actions.commitProp('fontSize', 20, 16)
  expect([node().fontSize, getStyleAt(node().styleRuns, 0).fontSize]).toEqual([20, undefined])
  editor.undoAction()
  expect(getStyleAt(node().styleRuns, 0).fontSize).toBe(32)
})
