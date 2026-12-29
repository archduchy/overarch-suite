import { afterEach, describe, expect, test } from 'bun:test'

import { defineComponent, h, reactive } from 'vue'

import { createDefaultEditorState, createEditor } from '@open-pencil/core'
import { SceneGraph, type Fill, type SceneNode } from '@open-pencil/scene-graph'
import { createTestRenderer, hostNode } from '@open-pencil/test-support/vue/renderer'
import { useAppearance } from '@open-pencil/vue/controls/appearance'
import { useConstraints } from '@open-pencil/vue/controls/constraints'
import { usePosition } from '@open-pencil/vue/controls/position'
import { useEditorPropertyList } from '@open-pencil/vue/controls/property-list'

import { provideEditor } from '#vue/editor/context'

const RED: Fill = {
  type: 'SOLID',
  color: { r: 1, g: 0, b: 0, a: 1 },
  opacity: 1,
  visible: true
}

const cleanups: (() => void)[] = []

afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup()
})

/** The Design panel's sections with `count` rectangles selected, side by side in a row or not. */
function mountPanel(count: number, parent: Partial<SceneNode> = {}) {
  const graph = new SceneGraph()
  const page = graph.getPages()[0].id
  const editor = createEditor({ graph, state: reactive(createDefaultEditorState(page)) })
  const frame = graph.createNode('FRAME', page, { width: 100, height: 100, ...parent })
  const layers = Array.from({ length: count }, (_, index) =>
    graph.createNode('RECTANGLE', frame.id, { x: index * 20, width: 10, height: 10 })
  )
  editor.runLayoutForNode(frame.id)
  // No panel or edit here reads a layer's plugin data on its own, so each read is a copy of the
  // whole layer.
  const read = { copies: 0 }
  for (const layer of layers) {
    const { pluginData } = layer
    Object.defineProperty(layer, 'pluginData', {
      configurable: true,
      enumerable: true,
      get: () => {
        read.copies++
        return pluginData
      }
    })
  }
  editor.select(layers.map((layer) => layer.id))

  let sections: ReturnType<typeof useSections> | undefined
  function useSections() {
    return {
      position: usePosition(),
      constraints: useConstraints(),
      appearance: useAppearance(),
      fills: useEditorPropertyList('fills'),
      strokes: useEditorPropertyList('strokes')
    }
  }
  const Panel = defineComponent({
    setup() {
      sections = useSections()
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
  cleanups.push(() => {
    app.unmount()
    editor.dispose()
  })
  if (!sections) throw new Error('Expected the panel sections')
  const panel = sections
  const x = panel.position.panelProp('x')
  /** What the panel shows, read as rendering it does. */
  const shown = () => ({
    x: x.value,
    opacity: panel.position.nodes.value.map((node) => node.opacity),
    fills: panel.fills.items.value.length,
    strokes: panel.strokes.items.value.length,
    horizontal: panel.constraints.horizontal.value,
    skew: panel.position.skewShown.value,
    radius: panel.appearance.cornerRadiusValue.value
  })
  shown()
  return {
    editor,
    layers,
    panel,
    shown,
    /** How many times layers were copied while `edit` ran and the panel showed it. */
    copiesFor(edit: () => void) {
      read.copies = 0
      edit()
      shown()
      return read.copies
    },
    /** How many layer changes were reported while `edit` ran. */
    updatesFor(edit: () => void) {
      let updates = 0
      const stop = editor.onEditorEvent('node:updated', () => {
        updates++
      })
      edit()
      stop()
      return updates
    }
  }
}

type MountedPanel = ReturnType<typeof mountPanel>

const EDITS: Record<string, (mounted: MountedPanel) => void> = {
  nudge: ({ editor }) => editor.nudgeSelected(1, 0),
  'add fill': ({ panel }) => panel.fills.actions.add(RED),
  opacity: ({ editor }) => editor.setOpacity(0.5),
  'opacity field': ({ panel }) => {
    panel.appearance.updateProp('opacity', 0.4)
    panel.appearance.commitProp('opacity', 0.4, 1)
  },
  'corner radius': ({ panel }) => {
    panel.appearance.updateUniformRadius(6)
    panel.appearance.commitUniformRadius()
  },
  constraints: ({ panel }) => panel.constraints.setAxis('horizontal', 'MAX')
}

describe('an edit of many selected layers', () => {
  for (const [name, edit] of Object.entries(EDITS)) {
    test(`${name} copies each layer a fixed number of times, and is one undo step`, () => {
      const few = mountPanel(20)
      const many = mountPanel(80)
      const steps: ((mounted: MountedPanel) => void)[] = [
        edit,
        ({ editor }) => editor.undoAction(),
        ({ editor }) => editor.redoAction()
      ]
      for (const step of steps) {
        const copiesPerLayer = few.copiesFor(() => step(few)) / 20
        expect(copiesPerLayer).toBeGreaterThan(0)
        expect(many.copiesFor(() => step(many)) / 80).toBeLessThanOrEqual(copiesPerLayer * 1.1)
      }

      many.editor.undoAction()
      expect(many.editor.undo.canUndo).toBe(false)
    })
  }

  test('shows the new value as soon as it is made', () => {
    const { editor, panel, shown } = mountPanel(3)
    panel.appearance.updateProp('opacity', 0.4)
    expect(shown().opacity).toEqual([0.4, 0.4, 0.4])
    panel.appearance.commitProp('opacity', 0.4, 1)
    panel.fills.actions.add(RED)
    expect(shown().fills).toBe(1)
    panel.appearance.updateUniformRadius(6)
    expect(shown().radius).toBe(6)
    editor.updateNode(editor.getSelectedNodes()[1].id, { skew: 10 })
    expect(shown().skew).toBe(true)
  })
})

describe('an edit of many layers in one auto layout', () => {
  const ROW: Partial<SceneNode> = { layoutMode: 'HORIZONTAL', itemSpacing: 4 }
  const IN_FLOW: Record<string, (mounted: MountedPanel) => void> = {
    'width field': ({ panel }) => {
      panel.appearance.updateProp('width', 30)
      panel.appearance.commitProp('width', 30, 10)
    },
    'show and hide': ({ editor }) => editor.toggleVisibility()
  }

  for (const [name, edit] of Object.entries(IN_FLOW)) {
    test(`${name} lays the row out once`, () => {
      const few = mountPanel(10, ROW)
      const many = mountPanel(40, ROW)
      const updatesPerLayer = few.updatesFor(() => edit(few)) / 10
      expect(many.updatesFor(() => edit(many)) / 40).toBeLessThanOrEqual(updatesPerLayer * 1.1)

      const last = many.layers[39]
      const edited = { x: last.x, width: last.width, visible: last.visible }
      many.editor.undoAction()
      expect(many.editor.undo.canUndo).toBe(false)
      many.editor.redoAction()
      expect({ x: last.x, width: last.width, visible: last.visible }).toEqual(edited)
    })
  }
})
