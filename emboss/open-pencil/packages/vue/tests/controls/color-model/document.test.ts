import { afterEach, beforeEach, describe, expect, jest, spyOn, test } from 'bun:test'

import { createApp, effectScope, nextTick, shallowReactive } from 'vue'

import { createDefaultEditorState, createEditor } from '@open-pencil/core'
import { SceneGraph, type Fill } from '@open-pencil/scene-graph'
import { colorToHexRaw } from '@open-pencil/scene-graph/color'
import { expectDefined } from '@open-pencil/test-support/assert'
import { useDocumentColors } from '@open-pencil/vue/controls/color-model'

import { EDITOR_KEY } from '#vue/editor/context'

const PAST_SETTLE_MS = 1000

const cleanups: Array<() => void> = []

beforeEach(() => {
  jest.useFakeTimers()
})

afterEach(() => {
  for (const cleanup of cleanups.splice(0).reverse()) cleanup()
  jest.useRealTimers()
})

function solid(r: number, g: number, b: number): Fill {
  return { type: 'SOLID', color: { r, g, b, a: 1 }, opacity: 1, visible: true }
}

/** A picker open on a page with one red layer. */
function openPicker() {
  const graph = new SceneGraph()
  const page = graph.getPages()[0]
  const state = shallowReactive(createDefaultEditorState(page.id))
  const editor = createEditor({ graph, state })
  const layer = graph.createNode('RECTANGLE', page.id, { fills: [solid(1, 0, 0)] })
  const app = createApp({ render: () => null })
  app.provide(EDITOR_KEY, editor)
  const scope = effectScope()
  const colors = expectDefined(
    app.runWithContext(() => scope.run(() => useDocumentColors())),
    'document colors'
  )
  cleanups.push(
    () => editor.dispose(),
    () => scope.stop()
  )
  const listed = () => colors.pageColors.value.map(({ color }) => colorToHexRaw(color))
  return { editor, layer, listed }
}

/** Drags through `steps` colors, the list on screen the whole time, as the picker shows it. */
async function dragColor({ editor, layer, listed }: ReturnType<typeof openPicker>, steps: number) {
  for (let step = 1; step <= steps; step++) {
    editor.updateNodeWithUndo(layer.id, { fills: [solid(0, step / steps, 0)] }, 'Set fill')
    await nextTick()
    listed()
    jest.advanceTimersByTime(16)
  }
}

describe('the colors of the page in a color picker', () => {
  test('are listed at once, and again with the new color after a drag', async () => {
    const picker = openPicker()
    expect(picker.listed()).toEqual(['FF0000'])
    await dragColor(picker, 20)
    jest.advanceTimersByTime(PAST_SETTLE_MS)
    expect(picker.listed()).toEqual(['00FF00'])
  })

  test('are not collected on each move of a drag', async () => {
    const picker = openPicker()
    picker.listed()
    const reads = spyOn(picker.editor.graph, 'getChildren')
    await dragColor(picker, 20)
    expect(reads).not.toHaveBeenCalled()
    jest.advanceTimersByTime(PAST_SETTLE_MS)
    picker.listed()
    expect(reads).toHaveBeenCalledTimes(1)
  })

  test('follow a switch to another page at once', () => {
    const { editor, listed } = openPicker()
    listed()
    const other = editor.graph.addPage('Other')
    editor.graph.createNode('RECTANGLE', other.id, { fills: [solid(0, 0, 1)] })
    editor.state.currentPageId = other.id
    expect(listed()).toEqual(['0000FF'])
  })
})
