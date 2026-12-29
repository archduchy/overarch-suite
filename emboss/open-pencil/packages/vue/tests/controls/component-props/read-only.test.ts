import { expect, test } from 'bun:test'

import { defineComponent, h } from 'vue'

import { createEditor, type Editor } from '@open-pencil/core'
import { createTestRenderer, hostNode } from '@open-pencil/test-support/vue/renderer'

import { useComponentPropertyAuthoring } from '#vue/controls/component-props'
import { useSlotAuthoring } from '#vue/controls/slots'
import { provideEditor } from '#vue/editor/context'

const renderer = createTestRenderer()

/** Whether the properties and the slots of the selected main component can change. */
function authoring(editor: Editor) {
  const read = { properties: false, slots: false }
  const Reader = defineComponent({
    setup() {
      read.properties = useComponentPropertyAuthoring().editable.value
      read.slots = useSlotAuthoring().editable.value
      return () => null
    }
  })
  const app = renderer.createApp(
    defineComponent({
      setup() {
        provideEditor(editor)
        return () => h(Reader)
      }
    })
  )
  app.mount(hostNode())
  app.unmount()
  return read
}

test("a read-only document's component properties and slots only show, names included", () => {
  const editor = createEditor()
  const component = editor.graph.createNode('COMPONENT', editor.state.currentPageId, {
    name: 'Card'
  })
  editor.select([component.id])
  expect(authoring(editor)).toEqual({ properties: true, slots: true })
  editor.setReadOnly(true)
  expect(authoring(editor)).toEqual({ properties: false, slots: false })
  editor.dispose()
})
