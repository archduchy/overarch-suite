import { afterEach, beforeEach, describe, expect, test } from 'bun:test'

import { createApp, effectScope, shallowReactive, type EffectScope } from 'vue'

import { createDefaultEditorState, createEditor, type Editor } from '@open-pencil/core'
import { SceneGraph } from '@open-pencil/scene-graph'
import type { Color } from '@open-pencil/scene-graph/primitives'

import { useSelectionColors } from '#vue/controls/selection-colors/use'
import { beginTypedEdit } from '#vue/controls/undo-batch/typed-edit'
import { EDITOR_KEY } from '#vue/editor/context'

const BLACK = { r: 0, g: 0, b: 0, a: 1 }
const RED = { r: 1, g: 0, b: 0, a: 1 }
/** Longer than the pause that ends a batch of changes. */
const PAUSE_MS = 350

let editor: Editor
let scope: EffectScope
let selection: ReturnType<typeof useSelectionColors>
let frame: string

beforeEach(() => {
  const graph = new SceneGraph()
  editor = createEditor({
    graph,
    state: shallowReactive(createDefaultEditorState(graph.getPages()[0].id))
  })
  frame = editor.graph.createNode('FRAME', editor.state.currentPageId, { fills: [] }).id
  const app = createApp({})
  app.provide(EDITOR_KEY, editor)
  scope = effectScope()
  const made = scope.run(() => app.runWithContext(useSelectionColors))
  if (!made) throw new Error('Expected the control')
  selection = made
})
afterEach(() => {
  scope.stop()
  editor.dispose()
})

function layer(opacity: number, color: Color = BLACK) {
  return editor.graph.createNode('RECTANGLE', frame, {
    fills: [{ type: 'SOLID', color, opacity, visible: true }]
  })
}

/** The row that stands for the color at this opacity. */
function row(opacity: number) {
  const index = selection.colors.value.findIndex((entry) => entry.opacity === opacity)
  if (index === -1) throw new Error(`No row at ${opacity}`)
  return index
}

/** Drags the opacity of a row from one percentage to another, a percent at a time. */
function drag(index: number, from: number, to: number) {
  const step = Math.sign(to - from)
  for (let percent = from + step; percent !== to + step; percent += step)
    selection.replace(index, { color: BLACK, opacity: percent / 100 })
}

describe('a color of the selection being edited', () => {
  test('leaves a layer alone whose opacity it passes', async () => {
    const title = layer(1)
    const subtitle = layer(0.6)
    editor.select([frame])
    const index = row(1)
    selection.begin()
    drag(index, 100, 60)
    // Resting there is one edit still, as long as the picker is open.
    await Bun.sleep(PAUSE_MS)
    drag(index, 60, 40)
    expect([title.fills[0].opacity, subtitle.fills[0].opacity]).toEqual([0.4, 0.6])
    expect(selection.colors.value.map((entry) => entry.opacity).toSorted()).toEqual([0.4, 0.6])

    // Escape puts the picker's first color back.
    selection.replace(index, { color: BLACK, opacity: 1 })
    selection.finish()
    expect([title.fills[0].opacity, subtitle.fills[0].opacity]).toEqual([1, 0.6])
  })

  test('leaves a layer alone whose color it passes', () => {
    const black = layer(1)
    const red = layer(1, RED)
    editor.select([frame])
    const index = selection.colors.value.findIndex((entry) => entry.color.r === 0)
    selection.begin()
    selection.replace(index, { color: RED, opacity: 1 })
    selection.replace(index, { color: { ...RED, b: 1 }, opacity: 1 })
    selection.finish()
    expect([black.fills[0].color.b, red.fills[0].color.b]).toEqual([1, 0])
  })

  test('is one undo step', () => {
    const title = layer(1)
    const subtitle = layer(0.6)
    editor.select([frame])
    const index = row(1)
    selection.begin()
    drag(index, 100, 40)
    selection.finish()
    editor.undoAction()
    expect([title.fills[0].opacity, subtitle.fills[0].opacity]).toEqual([1, 0.6])
  })

  test('is found again for the next edit, with every layer it now has', () => {
    const title = layer(1)
    const subtitle = layer(0.6)
    editor.select([frame])
    const index = row(1)
    selection.begin()
    drag(index, 100, 60)
    selection.finish()
    expect(selection.colors.value).toHaveLength(1)
    selection.replace(0, { color: BLACK, opacity: 0.2 })
    expect([title.fills[0].opacity, subtitle.fills[0].opacity]).toEqual([0.2, 0.2])
  })

  test('leaves other layers alone from the field of its row, without a picker', () => {
    const title = layer(1)
    const subtitle = layer(0.6)
    editor.select([frame])
    const end = beginTypedEdit()
    drag(row(1), 100, 40)
    end(false)
    expect([title.fills[0].opacity, subtitle.fills[0].opacity]).toEqual([0.4, 0.6])
    // The list is live again once the edit is over.
    editor.updateNodeWithUndo(title.id, { visible: true, fills: [] }, 'Clear')
    expect(selection.colors.value).toHaveLength(1)
  })

  test('is a new edit once other layers are selected', () => {
    const first = layer(1)
    const second = layer(1)
    const third = layer(0.6)
    editor.select([first.id, third.id])
    selection.replace(row(1), { color: BLACK, opacity: 0.9 })
    editor.select([second.id, third.id])
    selection.replace(row(1), { color: BLACK, opacity: 0.8 })
    expect([first, second, third].map((node) => node.fills[0].opacity)).toEqual([0.9, 0.8, 0.6])
  })
})
