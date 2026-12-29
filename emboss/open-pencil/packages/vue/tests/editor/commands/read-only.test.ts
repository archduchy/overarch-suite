import { describe, expect, test } from 'bun:test'

import { defineComponent, h } from 'vue'

import { createEditor, type Editor } from '@open-pencil/core'
import { createTestRenderer, hostNode } from '@open-pencil/test-support/vue/renderer'

import { useEditorCommands } from '#vue/editor/commands'
import { provideEditor } from '#vue/editor/context'
import { useMenuModel, type MenuEntry } from '#vue/editor/menu-model'

const renderer = createTestRenderer()

/** Runs `read` with the editor's commands and menus as a component under it gets them. */
function withMenus<T>(
  editor: Editor,
  read: (commands: ReturnType<typeof useEditorCommands>['commands'], menu: MenuEntry[]) => T
): T {
  const results: T[] = []
  const Reader = defineComponent({
    setup() {
      results.push(read(useEditorCommands().commands, useMenuModel().canvasMenu.value))
      return () => null
    }
  })
  const app = renderer.createApp(
    defineComponent({
      components: { Reader },
      setup() {
        provideEditor(editor)
        return () => h(Reader)
      }
    })
  )
  app.mount(hostNode())
  app.unmount()
  return results[0]
}

function editorWithTwoLayers() {
  const editor = createEditor()
  editor.graph.addPage('Second')
  const ids = [0, 50].map((x) => editor.createShape('RECTANGLE', x, 0, 20, 20))
  editor.select(ids)
  return editor
}

const enabledIn = (menu: readonly MenuEntry[]): string[] =>
  menu.flatMap((entry) => {
    if (entry.separator) return []
    if (entry.sub) return enabledIn(entry.sub)
    return entry.disabled ? [] : [entry.label]
  })

describe('commands of a document open read-only, as a version being viewed is', () => {
  test('change nothing, and still select', () => {
    const editor = editorWithTwoLayers()
    const enabled = () =>
      withMenus(editor, (commands) =>
        Object.values(commands).flatMap(({ id, enabled }) => (enabled.value ? [id] : []))
      )
    const editable = enabled()
    expect(editable).toContain('selection.duplicate')
    expect(editable).toContain('edit.undo')

    editor.setReadOnly(true)
    const viewed = enabled()
    const kept = viewed.filter((id) => id.startsWith('selection.') || id.startsWith('edit.'))
    expect(kept.filter((id) => !id.startsWith('selection.select'))).toEqual([])
    expect(kept).toContain('selection.selectAll')
    expect(viewed).toContain('view.zoomFit')
  })

  test('are all off in the canvas menu', () => {
    const editor = editorWithTwoLayers()
    expect(withMenus(editor, (_, menu) => enabledIn(menu))).toContain('Second')
    editor.setReadOnly(true)
    expect(withMenus(editor, (_, menu) => enabledIn(menu))).toEqual([])
  })
})
