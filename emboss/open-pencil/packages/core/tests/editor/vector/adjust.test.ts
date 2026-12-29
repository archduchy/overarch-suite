import { afterEach, describe, expect, test } from 'bun:test'

import { createEditorWithRenderer, disposeFlattenEditors } from '#core-tests/helpers/flatten'

import type { SceneNode } from '@open-pencil/scene-graph'
import { parseSVGPath } from '@open-pencil/scene-graph/parse-path'
import { expectDefined } from '@open-pencil/test-support/assert'

afterEach(disposeFlattenEditors)

type TestEditor = Awaited<ReturnType<typeof createEditorWithRenderer>>['editor']

function add(editor: TestEditor, type: SceneNode['type'], props: Partial<SceneNode>) {
  return editor.graph.createNode(type, editor.state.currentPageId, props)
}

function only(editor: TestEditor): SceneNode {
  const [id] = editor.state.selectedIds
  return expectDefined(editor.graph.getNode(id))
}

function box({ x, y, width, height }: SceneNode) {
  return [x, y, width, height].map((value) => Math.round(value * 100) / 100)
}

describe('Offset path', () => {
  test('grows and shrinks a rectangle live, in one undo step', async () => {
    const { editor } = await createEditorWithRenderer()
    const rect = add(editor, 'RECTANGLE', { name: 'Card', x: 10, y: 20, width: 100, height: 60 })
    editor.select([rect.id])
    const offset = expectDefined(editor.startPathAdjustment([rect], 'offset'))
    expect(offset.update({ amount: 5 })).toBe(true)
    expect(box(only(editor))).toEqual([5, 15, 110, 70])
    expect(offset.update({ amount: 12 })).toBe(true)
    expect(offset.update({ amount: -10 })).toBe(true)
    const vector = only(editor)
    expect(vector.type).toBe('VECTOR')
    expect(vector.name).toBe('Card')
    expect(box(vector)).toEqual([20, 30, 80, 40])
    expect(vector.vectorNetwork?.segments).toHaveLength(4)
    expect(editor.graph.getNode(rect.id)).toBeUndefined()
    editor.undoAction()
    expect(box(expectDefined(editor.graph.getNode(rect.id)))).toEqual([10, 20, 100, 60])
    expect([...editor.state.selectedIds]).toEqual([rect.id])
    expect(editor.undo.canUndo).toBe(false)
    editor.redoAction()
    expect(box(only(editor))).toEqual([20, 30, 80, 40])
  })

  test('cancelling puts the layer back and leaves no undo step', async () => {
    const { editor } = await createEditorWithRenderer()
    const star = add(editor, 'STAR', { x: 0, y: 0, width: 80, height: 80 })
    editor.select([star.id])
    const offset = expectDefined(editor.startPathAdjustment([star], 'offset'))
    offset.update({ amount: 8 })
    offset.cancel()
    expect(editor.graph.getNode(star.id)?.type).toBe('STAR')
    expect(editor.undo.canUndo).toBe(false)
    expect(offset.isActive()).toBe(false)
    expect(offset.update({ amount: 8 })).toBe(false)
  })

  test('keeps a turned vector turned about the same place', async () => {
    const { editor } = await createEditorWithRenderer()
    const vector = add(editor, 'VECTOR', {
      x: 50,
      y: 50,
      width: 100,
      height: 40,
      rotation: 30,
      vectorNetwork: parseSVGPath('M0 0 L100 0 L100 40 L0 40 Z', 'NONZERO')
    })
    editor.select([vector.id])
    const offset = expectDefined(editor.startPathAdjustment([vector], 'offset'))
    offset.update({ amount: 10 })
    offset.update({ amount: 20 })
    const after = only(editor)
    expect(after.id).toBe(vector.id)
    expect(after.rotation).toBe(30)
    expect(box(after)).toEqual([30, 30, 140, 80])
    // Back at nothing the layer is exactly as it was, and there is no step to undo.
    offset.update({ amount: 0 })
    expect(box(only(editor))).toEqual([50, 50, 100, 40])
    expect(editor.undo.canUndo).toBe(false)
    expect(offset.update({ amount: 5 })).toBe(true)
    expect(box(only(editor))).toEqual([45, 45, 110, 50])
  })

  test('turns an open path into its outline', async () => {
    const { editor } = await createEditorWithRenderer()
    const line = add(editor, 'VECTOR', {
      width: 100,
      height: 0,
      vectorNetwork: parseSVGPath('M0 0 L100 0', 'NONZERO')
    })
    editor.select([line.id])
    expectDefined(editor.startPathAdjustment([line], 'offset')).update({ amount: 10 })
    expect(box(only(editor))).toEqual([0, -10, 100, 20])
    expect(only(editor).vectorNetwork?.regions).toHaveLength(1)
  })

  test('grows the solid part of a ring into its hole', async () => {
    const { editor } = await createEditorWithRenderer()
    const ring = add(editor, 'VECTOR', {
      width: 100,
      height: 100,
      vectorNetwork: parseSVGPath(
        'M0 0 L100 0 L100 100 L0 100 Z M30 30 L70 30 L70 70 L30 70 Z',
        'EVENODD'
      )
    })
    editor.select([ring.id])
    const offset = expectDefined(editor.startPathAdjustment([ring], 'offset'))
    offset.update({ amount: 10 })
    const xs = expectDefined(only(editor).vectorNetwork).vertices.map(({ x }) => Math.round(x))
    expect([...new Set(xs)].toSorted((a, b) => a - b)).toEqual([0, 50, 70, 120])
  })

  test('says when a shape is too small to shrink that far, and keeps it', async () => {
    const { editor } = await createEditorWithRenderer()
    const small = add(editor, 'RECTANGLE', { x: 0, y: 0, width: 10, height: 10 })
    const big = add(editor, 'RECTANGLE', { x: 50, y: 0, width: 100, height: 100 })
    editor.select([small.id, big.id])
    const offset = expectDefined(editor.startPathAdjustment([small, big], 'offset'))
    expect(offset.update({ amount: -20 })).toBe(false)
    const boxes = [...editor.state.selectedIds].map((id) =>
      box(expectDefined(editor.graph.getNode(id)))
    )
    expect(boxes).toEqual([
      [0, 0, 10, 10],
      [70, 20, 60, 60]
    ])
  })

  test('ends when something else is edited, and skips locked layers', async () => {
    const { editor } = await createEditorWithRenderer()
    const rect = add(editor, 'RECTANGLE', { width: 40, height: 40 })
    const locked = add(editor, 'RECTANGLE', { width: 40, height: 40, locked: true })
    expect(editor.canAdjustPaths([locked], 'offset')).toBe(false)
    expect(editor.canAdjustPaths([rect], 'simplify')).toBe(false)
    const offset = expectDefined(editor.startPathAdjustment([rect, locked], 'offset'))
    offset.update({ amount: 3 })
    editor.updateNodeWithUndo(locked.id, { name: 'Other' }, 'Rename')
    expect(offset.isActive()).toBe(false)
    expect(offset.update({ amount: 9 })).toBe(false)
    expect(editor.graph.getNode(locked.id)?.width).toBe(40)
  })
})

describe('Simplify path', () => {
  test('takes points away as the amount rises, in one undo step', async () => {
    const { editor } = await createEditorWithRenderer()
    const points = Array.from({ length: 60 }, (_, index) => {
      const angle = (index / 60) * Math.PI * 2
      return `${50 + 50 * Math.cos(angle)} ${50 + 50 * Math.sin(angle)}`
    })
    const vectorNetwork = parseSVGPath(`M${points.join(' L')} Z`, 'NONZERO')
    const vector = add(editor, 'VECTOR', { width: 100, height: 100, vectorNetwork })
    editor.select([vector.id])
    const simplify = expectDefined(editor.startPathAdjustment([vector], 'simplify'))
    simplify.update({ amount: 10 })
    const some = expectDefined(only(editor).vectorNetwork).segments.length
    simplify.update({ amount: 60 })
    const few = expectDefined(only(editor).vectorNetwork).segments.length
    expect(some).toBeLessThan(60)
    expect(few).toBeLessThanOrEqual(some)
    editor.undoAction()
    expect(only(editor).vectorNetwork?.segments).toHaveLength(60)
    expect(editor.undo.canUndo).toBe(false)
  })
})
