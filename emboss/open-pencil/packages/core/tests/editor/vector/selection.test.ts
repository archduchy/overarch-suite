import { expect, test } from 'bun:test'

import { createEditor } from '@open-pencil/core'
import { vectorHandleId } from '@open-pencil/core/vector'
import { SceneGraph, type VectorNetwork } from '@open-pencil/scene-graph'
import { expectDefined } from '@open-pencil/test-support/assert'
const zero = { x: 0, y: 0 }

/** An open path through four points: 0 → 1 → 2 → 3. */
const PATH: VectorNetwork = {
  vertices: [
    { x: 0, y: 0 },
    { x: 100, y: 0 },
    { x: 100, y: 100 },
    { x: 0, y: 100 }
  ],
  segments: [0, 1, 2].map((start) => ({
    start,
    end: start + 1,
    tangentStart: zero,
    tangentEnd: zero
  })),
  regions: []
}

function editPath() {
  const graph = new SceneGraph()
  const pageId = expectDefined(graph.getPages()[0]).id
  const vector = graph.createNode('VECTOR', pageId, {
    width: 100,
    height: 100,
    vectorNetwork: PATH
  })
  const editor = createEditor({ graph })
  editor.enterNodeEditMode(vector.id)
  return { editor, graph, vector, es: expectDefined(editor.state.nodeEditState) }
}

test('Delete removes a selected segment, splitting the path and keeping its points', () => {
  const { editor, es } = editPath()
  es.selectedSegmentIndices = new Set([1])
  editor.nodeEditDeleteSelected()
  const after = expectDefined(editor.state.nodeEditState)
  expect(after.vertices).toHaveLength(4)
  expect(after.segments.map((s) => [s.start, s.end])).toEqual([
    [0, 1],
    [2, 3]
  ])
  expect(after.selectedSegmentIndices.size).toBe(0)
})

test('Delete removes the layer once nothing of the path is left', () => {
  const { graph, vector, editor, es } = editPath()
  es.selectedSegmentIndices = new Set([0, 1, 2])
  editor.nodeEditDeleteSelected()
  expect(editor.state.nodeEditState).toBeNull()
  expect(graph.getNode(vector.id)).toBeUndefined()
})

test('undo inside the path forgets the selected segments', () => {
  const { editor, es } = editPath()
  es.selectedSegmentIndices = new Set([0])
  editor.nodeEditDeleteSelected()
  expectDefined(editor.state.nodeEditState).selectedSegmentIndices = new Set([0])
  editor.undoAction()
  expect(expectDefined(editor.state.nodeEditState).segments).toHaveLength(3)
  expect(expectDefined(editor.state.nodeEditState).selectedSegmentIndices.size).toBe(0)
})

test('deleting every point keeps the edits made before it for undo', () => {
  const { editor, graph, vector, es } = editPath()
  editor.nodeEditPushHistory()
  es.vertices[3] = { ...es.vertices[3], y: 140 }
  es.selectedSegmentIndices = new Set([0, 1, 2])
  editor.nodeEditDeleteSelected()
  expect(editor.state.nodeEditState).toBeNull()
  expect(graph.getNode(vector.id)).toBeUndefined()

  editor.undo.undo()
  const restored = expectDefined(graph.getNode(vector.id)?.vectorNetwork)
  expect(restored.vertices.map(({ x, y }) => ({ x, y }))).toContainEqual({ x: 0, y: 140 })
})

test('mirroring a corner gives it smooth handles, undone as one step', () => {
  const { editor, es } = editPath()
  editor.nodeEditSelectVertex(1, false)
  editor.nodeEditSetMirroring('ANGLE_AND_LENGTH')

  expect(es.vertices[1].handleMirroring).toBe('ANGLE_AND_LENGTH')
  const incoming = es.segments[0].tangentEnd
  const outgoing = es.segments[1].tangentStart
  expect(Math.hypot(incoming.x, incoming.y)).toBeGreaterThan(0)
  expect(Math.sign(incoming.x)).toBe(-Math.sign(outgoing.x))

  editor.undoAction()
  const after = expectDefined(editor.state.nodeEditState)
  expect(after.vertices[1].handleMirroring ?? 'NONE').toBe('NONE')
  expect(after.segments[0].tangentEnd).toEqual(zero)
})

test('mirroring with a handle selected follows that handle, though its point is not selected', () => {
  const { editor, es } = editPath()
  es.segments[0].tangentEnd = { x: -10, y: 0 }
  es.segments[1].tangentStart = { x: 0, y: 40 }
  es.selectedVertexIndices = new Set()
  es.selectedHandles = new Set([vectorHandleId(1, 'tangentStart')])
  editor.nodeEditSetMirroring('ANGLE_AND_LENGTH')

  expect(es.vertices[1].handleMirroring).toBe('ANGLE_AND_LENGTH')
  expect(es.vertices[2].handleMirroring ?? 'NONE').toBe('NONE')
  expect(es.segments[1].tangentStart).toEqual({ x: 0, y: 40 })
  expect(es.segments[0].tangentEnd.x).toBeCloseTo(0)
  expect(es.segments[0].tangentEnd.y).toBeCloseTo(-40)
})
