import { afterEach, describe, expect, test } from 'bun:test'

import { defineComponent, h, reactive } from 'vue'

import { createDefaultEditorState, createEditor, type Editor } from '@open-pencil/core'
import { SceneGraph, type Fill, type SharedStyleKind } from '@open-pencil/scene-graph'
import { expectDefined } from '@open-pencil/test-support/assert'
import { createTestRenderer, hostNode } from '@open-pencil/test-support/vue/renderer'
import { useSharedStyleBinding } from '@open-pencil/vue/controls/shared-style'

import { provideEditor } from '#vue/editor/context'

let editor: Editor
let unmount: (() => void) | undefined

afterEach(() => {
  unmount?.()
  editor.dispose()
})

function solid(r: number, g: number, b: number): Fill {
  return { type: 'SOLID', color: { r, g, b, a: 1 }, opacity: 1, visible: true }
}

/** The style picker of `kind` with two rectangles filled `fills` selected. */
function mount(kind: SharedStyleKind, fills: [Fill[], Fill[]]) {
  const graph = new SceneGraph()
  editor = createEditor({
    graph,
    state: reactive(createDefaultEditorState(graph.getPages()[0].id))
  })
  const ids = fills.map(
    (own) => graph.createNode('RECTANGLE', editor.state.currentPageId, { fills: own }).id
  )
  editor.select(ids)
  let binding: ReturnType<typeof useSharedStyleBinding> | undefined
  const Control = defineComponent({
    setup() {
      binding = useSharedStyleBinding(kind)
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
  return { ids, binding: expectDefined(binding) }
}

const read = (id: string) => expectDefined(editor.graph.getNode(id))

describe('useSharedStyleBinding', () => {
  test('creates a style of the selection and applies it to every layer in one step', () => {
    const { ids, binding } = mount('fill', [[solid(1, 0, 0)], [solid(1, 0, 0)]])
    expect(binding.canCreate.value).toBe(true)
    const styleId = binding.create('Brand/Primary')
    expect(binding.styles.value.map((style) => style.name)).toEqual(['Brand/Primary'])
    expect(binding.styleId.value).toBe(styleId)
    expect(ids.map((id) => read(id).fillStyleId)).toEqual([styleId, styleId])

    editor.undoAction()
    expect(binding.styles.value).toEqual([])
    expect(ids.map((id) => read(id).fillStyleId)).toEqual([null, null])
  })

  test('applies and detaches a style on every selected layer', () => {
    const { ids, binding } = mount('fill', [[solid(1, 0, 0)], [solid(0, 0, 1)]])
    const styleId = expectDefined(editor.createStyle({ kind: 'fill', name: 'Ink' }))
    binding.bind(styleId)
    expect(ids.map((id) => read(id).fills[0]?.color)).toEqual([
      { r: 0, g: 0, b: 0, a: 1 },
      { r: 0, g: 0, b: 0, a: 1 }
    ])
    binding.unbind()
    expect(ids.map((id) => read(id).fillStyleId)).toEqual([null, null])
    expect(read(ids[0]).fills[0]?.color).toEqual({ r: 0, g: 0, b: 0, a: 1 })
    editor.undoAction()
    expect(ids.map((id) => read(id).fillStyleId)).toEqual([styleId, styleId])
  })

  test('makes no style of values that differ or are missing', () => {
    const mixed = mount('fill', [[solid(1, 0, 0)], [solid(0, 0, 1)]])
    expect(mixed.binding.canCreate.value).toBe(false)
    expect(mixed.binding.create('Mixed')).toBeNull()
    unmount?.()
    const { binding } = mount('stroke', [[], []])
    expect(binding.active.value).toBe(true)
    expect(binding.canCreate.value).toBe(false)
  })

  test('is inactive for the layer that keeps a style', () => {
    const { binding } = mount('fill', [[solid(1, 0, 0)], []])
    const styleId = expectDefined(editor.createStyle({ kind: 'fill', name: 'Ink' }))
    editor.select([expectDefined(editor.graph.getSharedStyleNode(styleId, 'FILL')).id])
    expect(binding.active.value).toBe(false)
  })
})
