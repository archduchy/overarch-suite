import { afterEach, describe, expect, test } from 'bun:test'

import { createEditor, type Editor } from '@open-pencil/core'
import type { Fill, Stroke } from '@open-pencil/scene-graph'
import { isViewHidden } from '@open-pencil/scene-graph/view-hidden'
import { expectDefined } from '@open-pencil/test-support/assert'

import { handleMarqueeMove } from '#vue/canvas/transform/marquee'
import {
  canSwapPaint,
  isHidingOthers,
  swapFillAndStroke,
  toggleHideOthers,
  unhideAllLayers,
  unlockAllLayers
} from '#vue/editor/commands/layer-batch'

let editor: Editor

afterEach(() => editor.dispose())

const RED: Fill = {
  type: 'SOLID',
  color: { r: 1, g: 0, b: 0, a: 1 },
  opacity: 1,
  visible: true
}
const BLUE: Stroke = {
  type: 'SOLID',
  color: { r: 0, g: 0, b: 1, a: 1 },
  opacity: 0.5,
  visible: true,
  weight: 6,
  align: 'OUTSIDE'
}

function start() {
  editor = createEditor()
  return editor
}

function rectangle(x: number, parentId?: string) {
  return editor.createShape('RECTANGLE', x, 0, 20, 20, parentId)
}

const node = (id: string) => expectDefined(editor.graph.getNode(id), id)

describe('unlock all and unhide all on this page', () => {
  test('reach nested layers of this page only, each as one undo step', () => {
    start()
    const frame = editor.createShape('FRAME', 0, 0, 100, 100)
    const inner = rectangle(10, frame)
    const top = rectangle(200)
    const other = editor.graph.addPage('Second')
    const elsewhere = editor.graph.createNode('RECTANGLE', other.id, {
      locked: true,
      visible: false
    }).id
    for (const id of [frame, inner, top]) editor.graph.updateNode(id, { locked: true })
    for (const id of [inner, top]) editor.graph.updateNode(id, { visible: false })

    unlockAllLayers(editor)
    expect([frame, inner, top, elsewhere].map((id) => node(id).locked)).toEqual([
      false,
      false,
      false,
      true
    ])
    unhideAllLayers(editor)
    expect([inner, top, elsewhere].map((id) => node(id).visible)).toEqual([true, true, false])

    editor.undoAction()
    expect([inner, top].map((id) => node(id).visible)).toEqual([false, false])
    expect(node(inner).locked).toBe(false)
    editor.undoAction()
    expect([frame, inner, top].map((id) => node(id).locked)).toEqual([true, true, true])
  })

  test('add no undo step when there is nothing to do', () => {
    start()
    rectangle(0)
    const before = editor.undo.peekUndo()?.id
    unlockAllLayers(editor)
    unhideAllLayers(editor)
    expect(editor.undo.peekUndo()?.id).toBe(before)
  })

  test('leave hidden what a component hides in its instances', () => {
    start()
    const component = editor.graph.createNode('COMPONENT', editor.state.currentPageId, {
      width: 40,
      height: 40
    })
    editor.graph.createNode('RECTANGLE', component.id, { name: 'shown', width: 10, height: 10 })
    editor.graph.createNode('RECTANGLE', component.id, {
      name: 'spare',
      width: 10,
      height: 10,
      visible: false
    })
    const instance = expectDefined(
      editor.graph.createInstance(component.id, editor.state.currentPageId),
      'instance'
    )
    const [shown, spare] = editor.graph.getChildren(instance.id)
    editor.setNodeVisibility(shown.id, false)
    // The component's own hidden layer is on another page, so the instance alone is asked.
    const other = editor.graph.addPage('Library')
    editor.graph.reparentNode(component.id, other.id)

    unhideAllLayers(editor)
    expect(node(shown.id).visible).toBe(true)
    expect(node(spare.id).visible).toBe(false)
  })
})

describe('swap fill and outline', () => {
  test('moves each paint to the other side and back in one step', () => {
    start()
    const id = rectangle(0)
    editor.graph.updateNode(id, { fills: [RED], strokes: [BLUE] })
    editor.select([id])

    swapFillAndStroke(editor)
    expect(node(id).fills).toEqual([
      { type: 'SOLID', color: BLUE.color, opacity: 0.5, visible: true }
    ])
    expect(node(id).strokes).toMatchObject([{ ...RED, weight: 6, align: 'OUTSIDE' }])

    editor.undoAction()
    expect(node(id).fills).toEqual([RED])
    expect(node(id).strokes).toMatchObject([BLUE])
  })

  test('gives a fill-only layer its fill as an outline, and keeps style and variable links', () => {
    start()
    const id = rectangle(0)
    editor.graph.updateNode(id, {
      fills: [RED],
      strokes: [],
      fillStyleId: 'style:red',
      boundVariables: { 'fills/0/color': 'variable:red' }
    })
    editor.select([id])
    swapFillAndStroke(editor)
    expect(node(id).fills).toEqual([])
    expect(node(id).strokes).toHaveLength(1)
    expect(node(id).strokes[0]).toMatchObject({ color: RED.color, weight: 1 })
    expect(node(id).strokeStyleId).toBe('style:red')
    expect(node(id).fillStyleId).toBeNull()
    expect(node(id).boundVariables).toEqual({ 'strokes/0/color': 'variable:red' })
  })

  test('is off while text is typed, a path is edited, or nothing is selected', () => {
    start()
    const id = rectangle(0)
    expect(canSwapPaint(editor)).toBe(false)
    editor.select([id])
    expect(canSwapPaint(editor)).toBe(true)
    editor.state.editingTextId = id
    expect(canSwapPaint(editor)).toBe(false)
  })
})

describe('hide the others', () => {
  function scene() {
    start()
    const kept = rectangle(0)
    const other = rectangle(40)
    const hidden = rectangle(80)
    editor.graph.updateNode(hidden, { visible: false })
    editor.select([kept])
    return { kept, other, hidden }
  }

  const layers = () => structuredClone([...editor.graph.getChildren(editor.state.currentPageId)])
  const hit = (x: number) =>
    editor.graph.hitTest(x, 10, editor.state.currentPageId)?.id ?? undefined

  test('changes no layer and no undo step, and brings back exactly what showed', () => {
    const { kept, other } = scene()
    const before = layers()
    const step = editor.undo.peekUndo()?.id

    toggleHideOthers(editor)
    expect(isHidingOthers(editor)).toBe(true)
    expect(isViewHidden(editor.graph, other)).toBe(true)
    expect(isViewHidden(editor.graph, kept)).toBe(false)
    expect(layers()).toEqual(before)
    expect(editor.undo.peekUndo()?.id).toBe(step)

    toggleHideOthers(editor)
    expect(isHidingOthers(editor)).toBe(false)
    expect(isViewHidden(editor.graph, other)).toBe(false)
    expect(layers()).toEqual(before)
  })

  test('keeps clicks, the selection box, and Select all off what it hides', () => {
    const { kept, other } = scene()
    expect(hit(50)).toBe(other)
    toggleHideOthers(editor)
    expect(hit(50)).toBeUndefined()
    expect(hit(10)).toBe(kept)
    handleMarqueeMove(
      editor,
      { type: 'marquee', startX: -10, startY: -10, selectsSection: false },
      200,
      50
    )
    expect([...editor.state.selectedIds]).toEqual([kept])
    editor.selectAll()
    expect([...editor.state.selectedIds]).toEqual([kept])
    toggleHideOthers(editor)
    expect(hit(50)).toBe(other)
  })

  test('can be turned off after a page change, a deletion, an undo, or a new layer', () => {
    const { kept, other } = scene()
    const first = editor.state.currentPageId
    toggleHideOthers(editor)
    const second = editor.graph.addPage('Second')
    editor.state.currentPageId = second.id
    expect(isHidingOthers(editor)).toBe(false)
    editor.state.currentPageId = first
    expect(isHidingOthers(editor)).toBe(true)

    editor.select([kept])
    editor.deleteSelected()
    const added = rectangle(120)
    expect(isViewHidden(editor.graph, added)).toBe(false)
    editor.undoAction()
    expect(isHidingOthers(editor)).toBe(true)
    toggleHideOthers(editor)
    for (const id of [kept, other, added]) {
      if (editor.graph.getNode(id)) expect(isViewHidden(editor.graph, id)).toBe(false)
    }
  })
})
