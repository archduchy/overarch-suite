import { describe, expect, test } from 'bun:test'

import { computed, defineComponent, h, reactive } from 'vue'

import { createDefaultEditorState, createEditor } from '@open-pencil/core'
import { SceneGraph } from '@open-pencil/scene-graph'
import { expectDefined } from '@open-pencil/test-support/assert'
import { createTestRenderer, hostNode } from '@open-pencil/test-support/vue/renderer'
import { useExport } from '@open-pencil/vue/document/export'

import { createExportSettingActions, createExportTargetState } from '#vue/document/export/helpers'
import { provideEditor } from '#vue/editor/context'

describe('createExportSettingActions', () => {
  test('a chosen scale replaces a fixed width or height and keeps the other options', () => {
    const editor = createEditor()
    const rect = editor.graph.createNode('RECTANGLE', editor.state.currentPageId, {
      width: 40,
      height: 20,
      exportSettings: [
        { scale: 1, format: 'png', size: { type: 'WIDTH', value: 300 }, contentsOnly: false }
      ]
    })
    const { updateScale } = createExportSettingActions(
      editor,
      computed(() => [rect.id])
    )

    updateScale(0, 2)

    expect(editor.graph.getNode(rect.id)?.exportSettings).toEqual([
      { scale: 2, format: 'png', contentsOnly: false }
    ])
  })
})

test('No dark edges in games goes to the PNG exports only, and off is left out again', () => {
  const editor = createEditor()
  const rect = editor.graph.createNode('RECTANGLE', editor.state.currentPageId, {
    width: 40,
    height: 20,
    exportSettings: [
      { scale: 1, format: 'png' },
      { scale: 2, format: 'jpg' }
    ]
  })
  const { updateBleedEdges } = createExportSettingActions(
    editor,
    computed(() => [rect.id])
  )
  const settings = () => editor.graph.getNode(rect.id)?.exportSettings

  updateBleedEdges(true)
  expect(settings()).toEqual([
    { scale: 1, format: 'png', bleedEdges: true },
    { scale: 2, format: 'jpg' }
  ])
  updateBleedEdges(false)
  expect(settings()).toEqual([
    { scale: 1, format: 'png' },
    { scale: 2, format: 'jpg' }
  ])
})

describe('exporting slices', () => {
  test('offers pictures and Contents only, which changes every export setting', () => {
    const graph = new SceneGraph()
    const pageId = graph.getPages()[0].id
    const editor = createEditor({ graph, state: reactive(createDefaultEditorState(pageId)) })
    const slice = editor.graph.createNode('SLICE', pageId, {
      exportSettings: [
        { scale: 1, format: 'png' },
        { scale: 2, format: 'png' }
      ]
    })
    const ids = computed(() => [slice.id])
    let shown: ReturnType<typeof createExportTargetState> | undefined
    const Panel = defineComponent({
      setup() {
        shown = createExportTargetState(editor, ids)
        return () => h('div')
      }
    })
    const app = createTestRenderer().createApp(
      defineComponent({
        setup() {
          provideEditor(editor)
          return () => h(Panel)
        }
      })
    )
    app.mount(hostNode())
    const state = () => expectDefined(shown, 'export state')
    expect(
      state()
        .formatOptions.value.map(({ value }) => value)
        .sort()
    ).toEqual(['jpg', 'pdf', 'png', 'svg', 'webp'])
    expect(state().contentsOnly.value).toBe(true)

    createExportSettingActions(editor, ids).updateContentsOnly(false)
    expect(state().contentsOnly.value).toBe(false)
    expect(
      editor.graph.getNode(slice.id)?.exportSettings.map((setting) => setting.contentsOnly)
    ).toEqual([false, false])
    editor.undo.undo()
    expect(state().contentsOnly.value).toBe(true)

    expect(state().bleedEdges.value).toBe(false)
    createExportSettingActions(editor, ids).updateBleedEdges(true)
    expect(state().bleedEdges.value).toBe(true)
    createExportSettingActions(editor, ids).updateFormat(0, 'jpg')
    createExportSettingActions(editor, ids).updateFormat(1, 'jpg')
    expect(state().bleedEdges.value).toBeNull()
    app.unmount()
    editor.dispose()
  })
})

describe('useExport', () => {
  test('offers Markdown only when every selected layer is a spec, and never for a page', () => {
    // The app's state is reactive, so the panel follows the selection.
    const graph = new SceneGraph()
    const pageId = graph.getPages()[0].id
    const editor = createEditor({ graph, state: reactive(createDefaultEditorState(pageId)) })
    const spec = editor.graph.createNode('SPEC', pageId, {})
    const rect = editor.graph.createNode('RECTANGLE', pageId, {})
    let exports: ReturnType<typeof useExport> | undefined
    const Panel = defineComponent({
      setup() {
        exports = useExport()
        return () => h('div')
      }
    })
    const app = createTestRenderer().createApp(
      defineComponent({
        setup() {
          provideEditor(editor)
          return () => h(Panel)
        }
      })
    )
    try {
      app.mount(hostNode())
      const formats = (ids: string[]) => {
        editor.select(ids)
        return exports?.formatOptions.value.map(({ value }) => value)
      }

      expect(formats([spec.id])).toEqual(expect.arrayContaining(['md', 'spec']))
      for (const ids of [[spec.id, rect.id], [rect.id], []]) {
        expect(formats(ids)).not.toContain('md')
        expect(formats(ids)).not.toContain('spec')
      }
    } finally {
      app.unmount()
      editor.dispose()
    }
  })
})
