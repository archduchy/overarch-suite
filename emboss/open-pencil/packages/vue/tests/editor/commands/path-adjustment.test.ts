import { afterEach, describe, expect, test } from 'bun:test'

import { defineComponent, h } from 'vue'

import { createEditor, type Editor, type PathAdjustmentAmount } from '@open-pencil/core'
import { createTestRenderer, hostNode } from '@open-pencil/test-support/vue/renderer'

import { openPathAdjustment, usePathAdjustment } from '#vue/editor/commands/path-adjustment'
import { provideEditor } from '#vue/editor/context'

let editor: Editor
let unmount: (() => void) | undefined
afterEach(() => {
  unmount?.()
  editor.dispose()
})

/** An editor with a layer selected, and the panel's side of the adjustment. */
function mount() {
  editor = createEditor()
  const id = editor.createShape('RECTANGLE', 0, 0, 100, 100)
  editor.select([id])
  const mounted: ReturnType<typeof usePathAdjustment>[] = []
  const Panel = defineComponent({
    setup() {
      mounted.push(usePathAdjustment())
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
  unmount = () => app.unmount()
  // The geometry needs a renderer and has tests of its own; here only the amounts asked for count.
  const updates: PathAdjustmentAmount[] = []
  editor.startPathAdjustment = (_, kind) => {
    let active = true
    return {
      kind,
      isActive: () => active,
      update: (to) => {
        updates.push({ ...to })
        return to.amount < 90
      },
      cancel: () => {
        active = false
        updates.push({ amount: 0 })
      }
    }
  }
  const [adjustment] = mounted
  return { adjustment, updates }
}

describe('the path adjustment panel', () => {
  test('opens with a first amount applied and follows its field', () => {
    const { adjustment, updates } = mount()
    expect(adjustment.kind.value).toBeNull()
    openPathAdjustment(editor, 'simplify')
    expect([adjustment.kind.value, adjustment.amount.value]).toEqual(['simplify', 20])
    adjustment.setAmount(95)
    expect(updates.map(({ amount }) => amount)).toEqual([20, 95])
    expect(adjustment.fits.value).toBe(false)
    adjustment.done()
    expect(adjustment.kind.value).toBeNull()
    expect(updates).toHaveLength(2)
  })

  test('cancelling puts the paths back, and selecting something else keeps them', () => {
    const { adjustment, updates } = mount()
    openPathAdjustment(editor, 'simplify')
    adjustment.cancel()
    expect(updates.at(-1)).toEqual({ amount: 0 })
    openPathAdjustment(editor, 'simplify')
    editor.clearSelection()
    expect(adjustment.kind.value).toBeNull()
    expect(updates.at(-1)?.amount).toBe(20)
  })
})
