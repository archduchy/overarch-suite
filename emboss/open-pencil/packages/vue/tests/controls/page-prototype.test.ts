import { afterEach, expect, test } from 'bun:test'

import { defineComponent, h, reactive } from 'vue'

import { createDefaultEditorState, createEditor, type Editor } from '@open-pencil/core'
import { SceneGraph } from '@open-pencil/scene-graph'
import { createTestRenderer, hostNode } from '@open-pencil/test-support/vue/renderer'
import { usePrototypeBackground } from '@open-pencil/vue/controls/page-prototype'

import { provideEditor } from '#vue/editor/context'

let editor: Editor
let unmount: (() => void) | undefined
afterEach(() => {
  unmount?.()
  unmount = undefined
  editor.dispose()
})

function mountBackground() {
  const graph = new SceneGraph()
  const pageId = graph.getPages()[0].id
  editor = createEditor({ graph, state: reactive(createDefaultEditorState(pageId)) })
  let control: ReturnType<typeof usePrototypeBackground> | undefined
  const Control = defineComponent({
    setup() {
      control = usePrototypeBackground()
      return () => h('div')
    }
  })
  const app = createTestRenderer().createApp(
    defineComponent({
      setup() {
        provideEditor(editor)
        return () => h(Control)
      }
    })
  )
  app.mount(hostNode())
  unmount = () => app.unmount()
  if (!control) throw new Error('Expected the background control')
  return { control, stored: () => graph.getNode(pageId)?.prototypeBackground ?? null }
}
const grey = (r: number, a = 1) => ({ r, g: 0.5, b: 0.5, a })

test('a drag in the picker is one undo step, and one put back leaves none', () => {
  const { control, stored } = mountBackground()
  expect(control.color.value).toEqual({ r: 0, g: 0, b: 0, a: 1 })
  for (const r of [0.1, 0.2, 0.3]) control.pick(grey(r))
  control.commit()
  expect(stored()).toEqual(grey(0.3))
  for (const r of [0.4, 0.5]) control.pick(grey(r))
  control.cancel()
  expect(stored()).toEqual(grey(0.3))
  control.pick(grey(0.9))
  control.commit()
  editor.undoAction()
  expect(stored()).toEqual(grey(0.3))
  editor.undoAction()
  expect(stored()).toBeNull()
  expect(editor.undo.canUndo).toBe(false)
})

test('a scrubbed opacity is one undo step, and undo during a drag takes back the drag', () => {
  const { control, stored } = mountBackground()
  control.pick(grey(0.2))
  control.commit()
  for (const a of [0.8, 0.6, 0.4]) control.setOpacity(a)
  expect(stored()).toEqual(grey(0.2, 0.4))
  control.pick(grey(0.7))
  editor.undoAction()
  expect(stored()).toEqual(grey(0.2, 0.4))
  editor.undoAction()
  expect(stored()).toEqual(grey(0.2))
  editor.undoAction()
  expect(stored()).toBeNull()
  control.pick(grey(0.6))
  unmount?.()
  unmount = undefined
  expect(editor.undo.isBatching).toBe(false)
  editor.undoAction()
  expect(stored()).toBeNull()
})
