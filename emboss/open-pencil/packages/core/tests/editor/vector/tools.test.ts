import { afterEach, describe, expect, test } from 'bun:test'

import { createEditor, resolveEditorProfile, type Editor } from '@open-pencil/core'
import type { Fill, SceneNode, VectorNetwork } from '@open-pencil/scene-graph'
import { expectDefined } from '@open-pencil/test-support/assert'

const zero = { x: 0, y: 0 }
const RED: Fill = {
  type: 'SOLID',
  color: { r: 1, g: 0, b: 0, a: 1 },
  opacity: 1,
  visible: true,
  blendMode: 'NORMAL'
}
const BLUE: Fill = { ...RED, color: { r: 0, g: 0, b: 1, a: 1 } }

/** A closed 100 × 100 square whose one region takes the layer's fills. */
const SQUARE = (): VectorNetwork => ({
  vertices: [
    { x: 0, y: 0 },
    { x: 100, y: 0 },
    { x: 100, y: 100 },
    { x: 0, y: 100 }
  ],
  segments: [0, 1, 2, 3].map((start) => ({
    start,
    end: (start + 1) % 4,
    tangentStart: zero,
    tangentEnd: zero
  })),
  regions: [{ windingRule: 'NONZERO', loops: [[0, 1, 2, 3]] }]
})

let editor: Editor
afterEach(() => editor.dispose())

/** A layer at (200, 100) holding `network`, open for editing. */
function open(network: VectorNetwork, props: Partial<SceneNode> = {}) {
  editor = createEditor()
  const { id } = editor.graph.createNode('VECTOR', editor.state.currentPageId, {
    x: 200,
    y: 100,
    width: 100,
    height: 100,
    fills: [RED],
    vectorNetwork: network,
    ...props
  })
  editor.enterNodeEditMode(id)
  const layer = () => expectDefined(editor.graph.getNode(id), 'layer')
  return { layer, network: () => expectDefined(layer().vectorNetwork, 'network') }
}

describe('Cut tool', () => {
  test('splits a segment where it is clicked and selects the two new ends', () => {
    const { network } = open(SQUARE())
    expect(editor.nodeEditCutAt(250, 100)).toBe(true)
    expect(network().vertices).toHaveLength(6)
    expect(network().vertices.filter(({ x, y }) => x === 50 && y === 0)).toHaveLength(2)
    expect(editor.getNodeEditState()?.selectedVertexIndices.size).toBe(2)
  })

  test('opens the path at a clicked point, within reach on screen at any zoom', () => {
    const { network } = open(SQUARE())
    editor.state.zoom = 4
    expect(editor.nodeEditCutAt(197, 100)).toBe(false)
    expect(editor.nodeEditCutAt(199, 100)).toBe(true)
    expect(network().vertices).toHaveLength(5)
  })

  test('a line across a filled shape leaves two closed pieces, as one undo step', () => {
    const { network } = open(SQUARE())
    expect(editor.nodeEditCutAcross({ x: 250, y: 50 }, { x: 250, y: 250 })).toBe(true)
    expect(network().regions).toHaveLength(2)
    editor.undoAction()
    expect(network()).toEqual(SQUARE())
  })

  test('does nothing away from the path, and adds no undo step', () => {
    const { network } = open(SQUARE())
    expect(editor.nodeEditCutAt(250, 150)).toBe(false)
    expect(editor.nodeEditCutAcross({ x: 0, y: 0 }, { x: 10, y: 10 })).toBe(false)
    expect(network()).toEqual(SQUARE())
    expect(editor.undo.undoLabel).not.toBe('Edit vector')
  })
})

describe('Paint bucket', () => {
  test('empties a filled area and fills it again, a step each', () => {
    const { network } = open(SQUARE())
    expect(editor.nodeEditPaintAt(250, 150)).toBe(true)
    expect(network().regions.map(({ fills }) => fills)).toEqual([[]])
    expect(editor.nodeEditPaintAt(250, 150)).toBe(true)
    expect(network().regions.map(({ fills }) => fills)).toEqual([undefined])
    editor.undoAction()
    expect(network().regions.map(({ fills }) => fills)).toEqual([[]])
    editor.undoAction()
    expect(network()).toEqual(SQUARE())
  })

  test('gives a layer without fills one, in the same undo step', () => {
    const { layer, network } = open(SQUARE(), { fills: [] })
    expect(editor.nodeEditPaintAt(250, 150)).toBe(true)
    expect(layer().fills).toHaveLength(1)
    expect(network().regions).toHaveLength(1)
    editor.undoAction()
    expect(layer().fills).toEqual([])
    expect(network()).toEqual(SQUARE())
  })

  test('shows the area under the pointer, and nothing outside', () => {
    open(SQUARE())
    editor.nodeEditToolHover('PAINT_BUCKET', 250, 150)
    expect(editor.getNodeEditState()?.toolOverlay?.kind).toBe('area')
    editor.nodeEditToolHover('PAINT_BUCKET', 350, 150)
    expect(editor.getNodeEditState()?.toolOverlay).toBeNull()
  })
})

test('Lasso selects the points inside its outline and the segments between them', () => {
  open(SQUARE())
  const outline = [
    { x: 190, y: 90 },
    { x: 310, y: 90 },
    { x: 310, y: 110 },
    { x: 190, y: 110 }
  ]
  editor.nodeEditLasso(outline, false)
  const session = expectDefined(editor.getNodeEditState(), 'path')
  expect([...session.selectedVertexIndices]).toEqual([0, 1])
  expect([...session.selectedSegmentIndices]).toEqual([0])
  editor.nodeEditLasso(
    outline.map(({ x, y }) => ({ x, y: y + 100 })),
    true
  )
  expect(session.selectedVertexIndices.size).toBe(4)
  editor.nodeEditLasso([], false)
  expect(session.selectedVertexIndices.size).toBe(0)
})

describe('region fills through vector editing', () => {
  const painted = (): VectorNetwork => ({
    ...SQUARE(),
    regions: [{ windingRule: 'NONZERO', loops: [[0, 1, 2, 3]], fills: [BLUE], fillStyleId: 'S:1' }]
  })

  test('opening and leaving a path keeps them and adds no undo step', () => {
    const { network } = open(painted())
    editor.exitNodeEditMode(true)
    expect(network()).toEqual(painted())
    expect(editor.undo.undoLabel).not.toBe('Edit vector')
  })

  test('an edit of the path keeps them', () => {
    const { network } = open(painted())
    editor.nodeEditAddVertex(250, 100)
    editor.exitNodeEditMode(true)
    expect(network().regions[0]).toMatchObject({ fills: [BLUE], fillStyleId: 'S:1' })
  })
})

describe('vector edit tools', () => {
  const key = (code: string) => resolveEditorProfile(editor.state).toolKeys[code]

  test('have keys only while a path is open, and give way to Move when it closes', () => {
    open(SQUARE())
    expect([key('X'), key('Q'), key('Shift+B')]).toEqual(['CUT', 'LASSO', 'PAINT_BUCKET'])
    editor.setTool('CUT')
    expect(editor.state.activeTool).toBe('CUT')
    expect(editor.state.nodeEditState).toBeTruthy()
    editor.exitNodeEditMode(true)
    expect(editor.state.activeTool).toBe('SELECT')
    expect([key('X'), key('Q'), key('Shift+B')]).toEqual([undefined, undefined, undefined])
    editor.setTool('CUT')
    expect(editor.state.activeTool).toBe('SELECT')
  })

  test('are off where only handles may change', () => {
    open(SQUARE())
    editor.setHostRestrictions({ pathEdits: 'handles' })
    expect(key('X')).toBeUndefined()
    expect(editor.nodeEditCutAt(250, 100)).toBe(false)
    expect(editor.nodeEditPaintAt(250, 150)).toBe(false)
  })
})
