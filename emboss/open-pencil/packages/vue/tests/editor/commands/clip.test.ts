import { afterEach, describe, expect, test } from 'bun:test'

import { createEditor, type Editor } from '@open-pencil/core'
import { isClippedToBelow } from '@open-pencil/scene-graph/pictures'
import { expectDefined } from '@open-pencil/test-support/assert'

import { clipChange, isClippedNow, toggleClip } from '#vue/editor/commands/clip'

let editor: Editor

afterEach(() => editor.dispose())

function layers(count: number, parentId?: string) {
  return Array.from({ length: count }, (_, index) =>
    editor.createShape('RECTANGLE', index * 5, 0, 20, 20, parentId)
  )
}

const node = (id: string) => expectDefined(editor.graph.getNode(id), id)
const clipped = (ids: readonly string[]) => ids.map((id) => isClippedToBelow(node(id)))

describe('clipping to the layer below', () => {
  test('clips every picked layer that has one, and lets them go again, each as one step', () => {
    editor = createEditor()
    const ids = layers(3)
    toggleClip(editor, ids.map(node))
    expect(clipped(ids)).toEqual([false, true, true])
    expect(ids.map((id) => isClippedNow(editor.graph, id))).toEqual([false, true, true])
    toggleClip(editor, ids.map(node))
    expect(clipped(ids)).toEqual([false, false, false])
    editor.undoAction()
    expect(clipped(ids)).toEqual([false, true, true])
    editor.undoAction()
    expect(clipped(ids)).toEqual([false, false, false])
  })

  test('has nothing to do for the lowest layer, a mask, and the layer right above one', () => {
    editor = createEditor()
    const [lowest, mask, above] = layers(3)
    editor.graph.updateNode(mask, { isMask: true })
    for (const id of [lowest, mask, above]) expect(clipChange(editor.graph, [node(id)])).toBeNull()
    editor.graph.updateNode(mask, { visible: false })
    expect(clipChange(editor.graph, [node(above)])).toEqual({ ids: [above], isClipped: true })
  })

  test('a layer that lost what was below it can still be let go', () => {
    editor = createEditor()
    const [lower, upper] = layers(2)
    toggleClip(editor, [node(upper)])
    editor.graph.deleteNode(lower)
    expect(isClippedNow(editor.graph, upper)).toBe(false)
    expect(clipChange(editor.graph, [node(upper)])).toEqual({ ids: [upper], isClipped: false })
  })

  test('leaves the layers of an instance to their component', () => {
    editor = createEditor()
    const frame = editor.createShape('FRAME', 0, 0, 100, 100)
    layers(2, frame)
    editor.select([frame])
    editor.createComponentFromSelection()
    const component = expectDefined(editor.getSelectedNode(), 'component')
    const instance = expectDefined(
      editor.createInstanceFromComponent(component.id, 200, 0),
      'instance'
    )
    const upper = expectDefined(node(instance).childIds.at(-1), 'upper layer')
    expect(clipChange(editor.graph, [node(upper)])).toBeNull()
    const own = expectDefined(component.childIds.at(-1), 'upper layer of the component')
    expect(clipChange(editor.graph, [node(own)])).toEqual({ ids: [own], isClipped: true })
  })
})
