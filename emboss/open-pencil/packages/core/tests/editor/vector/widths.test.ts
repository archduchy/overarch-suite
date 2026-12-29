import { afterEach, describe, expect, test } from 'bun:test'

import { createEditor, type Editor } from '@open-pencil/core'
import type { SceneNode, Stroke } from '@open-pencil/scene-graph'
import { parseSVGPath } from '@open-pencil/scene-graph/parse-path'
import { expectDefined } from '@open-pencil/test-support/assert'

const STROKE: Stroke = {
  type: 'SOLID',
  color: { r: 0, g: 0, b: 0, a: 1 },
  opacity: 1,
  visible: true,
  weight: 40,
  align: 'CENTER'
}

let editor: Editor
afterEach(() => editor.dispose())

/** A 200 px line at (100, 100) with a 40 px stroke, open with the Variable width tool. */
function open(path = 'M0 0 L200 0', props: Partial<SceneNode> = {}) {
  editor = createEditor()
  const { id } = editor.graph.createNode('VECTOR', editor.state.currentPageId, {
    x: 100,
    y: 100,
    width: 200,
    height: 0,
    vectorNetwork: parseSVGPath(path, 'NONZERO'),
    strokes: [STROKE],
    ...props
  })
  editor.enterNodeEditMode(id)
  editor.setTool('VARIABLE_WIDTH')
  const layer = () => expectDefined(editor.graph.getNode(id), 'layer')
  return { id, layer, points: () => layer().variableWidthPoints }
}

/** Presses, drags, and releases as one gesture. */
function drag(from: [number, number], to: [number, number], options = {}) {
  expect(editor.nodeEditPressWidth(...from)).toBe(true)
  editor.nodeEditDragWidth((from[0] + to[0]) / 2, (from[1] + to[1]) / 2, options)
  editor.nodeEditDragWidth(...to, options)
  editor.commitNodeEditChanges()
}

describe('Variable width tool', () => {
  test('a click that would leave more points than are drawn adds none', () => {
    const point = { segmentId: 1, position: 0.5, ascent: 1, descent: 1 }
    const full = Array.from({ length: 998 }, () => point)
    const { points } = open('M0 0 L200 0 M0 50 L200 50', { variableWidthPoints: full })
    expect(editor.nodeEditPressWidth(250, 100)).toBe(false)
    expect(points()).toHaveLength(998)
  })

  test('a click on the path adds a point, with one at each end of a path without any', () => {
    const { points } = open()
    drag([250, 100], [250, 100])
    expect(points()).toEqual([
      { segmentId: 0, position: 0, ascent: 0.5, descent: 0.5 },
      { segmentId: 0, position: 1, ascent: 0.5, descent: 0.5 },
      { segmentId: 0, position: 0.75, ascent: 0.5, descent: 0.5 }
    ])
    editor.undoAction()
    expect(points()).toEqual([])
    expect(editor.getNodeEditState()?.widthPoints).toEqual([])
    expect(editor.nodeEditPressWidth(250, 200)).toBe(false)
  })

  test('a drag of a handle widens both sides, or one with Alt, a step each', () => {
    const { points } = open()
    drag([200, 100], [200, 100])
    // The handles of a 40 px stroke are 20 px off the path.
    drag([200, 80], [200, 60])
    expect(points()[2]).toMatchObject({ position: 0.5, ascent: 1, descent: 1 })
    drag([200, 140], [200, 110], { oneSide: true })
    expect(points()[2]).toMatchObject({ ascent: 1, descent: 0.25 })
    drag([200, 60], [200, 300])
    expect(points()[2]).toMatchObject({ ascent: 0, descent: 0 })
    editor.undoAction()
    expect(points()[2]).toMatchObject({ ascent: 1, descent: 0.25 })
    editor.undoAction()
    expect(points()[2]).toMatchObject({ ascent: 1, descent: 1 })
    editor.undoAction()
    expect(points()[2]).toMatchObject({ ascent: 0.5, descent: 0.5 })
    editor.undoAction()
    expect(points()).toEqual([])
  })

  test('a drag of the point moves it along the path, snapping to ends and middle', () => {
    const { points } = open('M0 0 L100 0 L200 0')
    drag([140, 100], [140, 100])
    const place = () => {
      const { segmentId, position } = points()[2]
      return [segmentId, Math.round(position * 100) / 100]
    }
    expect(place()).toEqual([0, 0.4])
    drag([140, 100], [220, 170])
    expect(place()).toEqual([1, 0.2])
    drag([220, 100], [253, 100])
    expect(place()).toEqual([1, 0.5])
    drag([250, 100], [253, 100], { free: true })
    expect(place()).toEqual([1, 0.53])
  })

  test('Delete removes the selected points and leaves the path', () => {
    const { layer, points } = open()
    drag([200, 100], [200, 100])
    editor.nodeEditDeleteSelected()
    editor.commitNodeEditChanges()
    expect(points()).toHaveLength(2)
    expect(layer().vectorNetwork?.segments).toHaveLength(1)
    editor.undoAction()
    expect(points()).toHaveLength(3)
  })

  test('works on a turned or mirrored layer, whose sides stay its own', () => {
    const { points } = open('M0 0 L200 0', { flipY: true })
    drag([200, 100], [200, 100])
    // Mirrored, the ascent shows below the path.
    drag([200, 120], [200, 140], { oneSide: true })
    expect(points()[2]).toMatchObject({ ascent: 1, descent: 0.5 })
  })

  test('does nothing on a branching path, a dashed stroke, or none', () => {
    for (const strokes of [[], [{ ...STROKE, dashPattern: [4, 4] }]]) {
      const { points } = open('M0 0 L200 0', { strokes })
      expect(editor.nodeEditPressWidth(200, 100)).toBe(false)
      expect(points()).toEqual([])
      editor.dispose()
    }
    open()
  })

  test('points go along with a cut, and none names a segment that is gone', () => {
    const { layer, points } = open('M0 0 L100 0 L200 0')
    drag([250, 100], [250, 100])
    drag([250, 80], [250, 60])
    expect(editor.nodeEditCutAt(150, 100)).toBe(true)
    const segments = layer().vectorNetwork?.segments.length ?? 0
    expect(segments).toBe(3)
    expect(points().every(({ segmentId }) => segmentId < segments)).toBe(true)
    expect(points().some(({ ascent, position }) => ascent === 1 && position === 0.5)).toBe(true)
    editor.undoAction()
    expect(points()).toHaveLength(3)
  })

  test('shows a profile chosen in the panel, and cancelling puts back what was there', () => {
    const { id, points } = open()
    const wedge = [{ segmentId: 0, position: 0, ascent: 0.5, descent: 0 }]
    editor.updateNodeWithUndo(id, { variableWidthPoints: wedge }, 'Change width profile')
    expect(editor.getNodeEditState()?.widthPoints).toEqual(wedge)
    editor.nodeEditPressWidth(250, 100)
    editor.exitNodeEditMode(false)
    expect(points()).toEqual(wedge)
  })
})
