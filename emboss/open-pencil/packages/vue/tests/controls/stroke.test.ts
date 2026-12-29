import { describe, expect, test } from 'bun:test'

import { compact } from 'es-toolkit/array'
import { computed, ref } from 'vue'

import { createEditor } from '@open-pencil/core'
import type { SceneNode } from '@open-pencil/scene-graph'
import { firstPageId, makeSceneGraph } from '@open-pencil/test-support/scene'

import { MIXED, type MixedValue } from '#vue/controls/node-props/use'
import {
  DEFAULT_STROKE,
  createStrokeGeometryActions,
  createStrokeGeometryState,
  isStrokeCapValue
} from '#vue/controls/stroke/helpers'
import {
  createWidthProfileActions,
  createWidthProfileState
} from '#vue/controls/stroke/width-profile'
function strokedRect(overrides: Partial<SceneNode> = {}) {
  const graph = makeSceneGraph()
  const node = graph.createNode('RECTANGLE', firstPageId(graph), {
    strokes: [{ ...DEFAULT_STROKE }],
    ...overrides
  })
  return { graph, node }
}

function merged(nodes: SceneNode[]) {
  return <K extends keyof SceneNode>(key: K): MixedValue<SceneNode[K]> => {
    const first = nodes[0]?.[key]
    if (first === undefined || nodes.some((node) => node[key] !== first)) return MIXED
    return first
  }
}

describe('stroke geometry controls', () => {
  test('is active only when every selected node has a stroke and reports mixed values', () => {
    const { node } = strokedRect()
    const other = structuredClone(node)
    other.id = 'other'
    other.strokeJoin = 'BEVEL'
    const nodes = ref([node, other])
    const state = createStrokeGeometryState({
      nodes: computed(() => nodes.value),
      merged: (key) => merged(nodes.value)(key)
    })

    expect(state.advancedActive.value).toBe(true)
    expect(state.cap.value).toBe('NONE')
    expect(state.join.value).toBe(MIXED)

    nodes.value[1].strokes = []
    expect(state.advancedActive.value).toBe(false)
  })

  test('synchronizes node and paint cap and join with one multi-selection undo', () => {
    const graph = makeSceneGraph()
    const pageId = firstPageId(graph)
    const first = graph.createNode('RECTANGLE', pageId, { strokes: [{ ...DEFAULT_STROKE }] })
    const second = graph.createNode('RECTANGLE', pageId, { strokes: [{ ...DEFAULT_STROKE }] })
    const editor = createEditor({ graph })
    const nodes = computed(() => compact([graph.getNode(first.id), graph.getNode(second.id)]))
    const actions = createStrokeGeometryActions(editor, nodes)

    actions.setCap('ROUND')
    actions.setJoin('BEVEL')
    expect(graph.getNode(first.id)).toMatchObject({
      strokeCap: 'ROUND',
      strokeJoin: 'BEVEL',
      strokes: [{ cap: 'ROUND', join: 'BEVEL' }]
    })
    expect(graph.getNode(second.id)?.strokes[0]).toMatchObject({ cap: 'ROUND', join: 'BEVEL' })

    editor.undo.undo()
    expect(graph.getNode(first.id)?.strokeJoin).toBe('MITER')
    expect(graph.getNode(second.id)?.strokeJoin).toBe('MITER')
    expect(graph.getNode(first.id)?.strokeCap).toBe('ROUND')
  })

  test('previews and commits miter limit as one multi-selection undo step', () => {
    const graph = makeSceneGraph()
    const pageId = firstPageId(graph)
    const first = graph.createNode('RECTANGLE', pageId, { strokes: [{ ...DEFAULT_STROKE }] })
    const second = graph.createNode('RECTANGLE', pageId, {
      strokes: [{ ...DEFAULT_STROKE }],
      strokeMiterLimit: 8
    })
    const editor = createEditor({ graph })
    const nodes = computed(() => compact([graph.getNode(first.id), graph.getNode(second.id)]))
    const actions = createStrokeGeometryActions(editor, nodes)

    actions.updateMiterLimit(12)
    expect(graph.getNode(first.id)?.strokeMiterLimit).toBe(12)
    expect(graph.getNode(second.id)?.strokeMiterLimit).toBe(12)
    actions.commitMiterLimit(12)

    editor.undo.undo()
    expect(graph.getNode(first.id)?.strokeMiterLimit).toBe(4)
    expect(graph.getNode(second.id)?.strokeMiterLimit).toBe(8)
  })
})

describe('stroke cap values', () => {
  test('isStrokeCapValue accepts every cap the picker offers and rejects junk', () => {
    for (const value of ['NONE', 'ROUND', 'SQUARE', 'ARROW_LINES', 'ARROW_EQUILATERAL']) {
      expect(isStrokeCapValue(value)).toBe(true)
    }
    expect(isStrokeCapValue('MITER')).toBe(false)
    expect(isStrokeCapValue('')).toBe(false)
  })
})

describe('setCap with per-vertex overrides', () => {
  test('applying a node-wide cap clears per-vertex overrides', () => {
    const graph = makeSceneGraph()
    const pageId = firstPageId(graph)
    const vector = graph.createNode('VECTOR', pageId, {
      strokes: [{ ...DEFAULT_STROKE }],
      vectorNetwork: {
        vertices: [
          { x: 0, y: 0 },
          { x: 100, y: 0, strokeCap: 'ARROW_EQUILATERAL' }
        ],
        segments: [{ start: 0, end: 1, tangentStart: { x: 0, y: 0 }, tangentEnd: { x: 0, y: 0 } }],
        regions: []
      }
    })
    const editor = createEditor({ graph })
    const nodes = computed(() => compact([graph.getNode(vector.id)]))
    const actions = createStrokeGeometryActions(editor, nodes)

    actions.setCap('ROUND')
    const updated = graph.getNode(vector.id)
    expect(updated?.strokeCap).toBe('ROUND')
    expect(updated?.vectorNetwork?.vertices.some((vertex) => vertex.strokeCap)).toBe(false)
  })
})

describe('cap state with per-vertex overrides', () => {
  test('differing vertex caps report MIXED so the picker always fires', () => {
    const graph = makeSceneGraph()
    const vector = graph.createNode('VECTOR', firstPageId(graph), {
      strokes: [{ ...DEFAULT_STROKE }],
      vectorNetwork: {
        vertices: [
          { x: 0, y: 0 },
          { x: 100, y: 0, strokeCap: 'ARROW_EQUILATERAL' }
        ],
        segments: [{ start: 0, end: 1, tangentStart: { x: 0, y: 0 }, tangentEnd: { x: 0, y: 0 } }],
        regions: []
      }
    })
    const nodes = ref([vector])
    const state = createStrokeGeometryState({
      nodes: computed(() => nodes.value),
      merged: (key) => merged(nodes.value)(key)
    })

    expect(state.cap.value).toBe(MIXED)
  })

  test('a vertex cap equal to the node cap is not MIXED', () => {
    const graph = makeSceneGraph()
    const vector = graph.createNode('VECTOR', firstPageId(graph), {
      strokeCap: 'ARROW_EQUILATERAL',
      strokes: [{ ...DEFAULT_STROKE }],
      vectorNetwork: {
        vertices: [
          { x: 0, y: 0, strokeCap: 'ARROW_EQUILATERAL' },
          { x: 100, y: 0, strokeCap: 'ARROW_EQUILATERAL' }
        ],
        segments: [{ start: 0, end: 1, tangentStart: { x: 0, y: 0 }, tangentEnd: { x: 0, y: 0 } }],
        regions: []
      }
    })
    const nodes = ref([vector])
    const state = createStrokeGeometryState({
      nodes: computed(() => nodes.value),
      merged: (key) => merged(nodes.value)(key)
    })

    expect(state.cap.value).toBe('ARROW_EQUILATERAL')
  })

  test('setCap resolves MIXED to a concrete cap and undo restores it', () => {
    const graph = makeSceneGraph()
    const vector = graph.createNode('VECTOR', firstPageId(graph), {
      strokes: [{ ...DEFAULT_STROKE }],
      vectorNetwork: {
        vertices: [
          { x: 0, y: 0 },
          { x: 100, y: 0, strokeCap: 'ARROW_LINES' }
        ],
        segments: [{ start: 0, end: 1, tangentStart: { x: 0, y: 0 }, tangentEnd: { x: 0, y: 0 } }],
        regions: []
      }
    })
    const editor = createEditor({ graph })
    const nodes = computed(() => compact([graph.getNode(vector.id)]))
    const capState = () =>
      createStrokeGeometryState({ nodes, merged: (key) => merged(nodes.value)(key) }).cap.value

    expect(capState()).toBe(MIXED)
    createStrokeGeometryActions(editor, nodes).setCap('ROUND')
    expect(capState()).toBe('ROUND')
    editor.undo.undo()
    expect(capState()).toBe(MIXED)
  })
})

describe('width profile', () => {
  function lines() {
    const graph = makeSceneGraph()
    const page = firstPageId(graph)
    const editor = createEditor({ graph })
    const ids = [0, 1].map(
      () => graph.createNode('LINE', page, { width: 100, strokes: [{ ...DEFAULT_STROKE }] }).id
    )
    const revision = ref(0)
    const nodes = computed(() => {
      void revision.value
      return compact(ids.map((id) => graph.getNode(id))).map((node) => ({ ...node }))
    })
    const state = createWidthProfileState(nodes)
    const read = () => {
      revision.value++
      return state.value
    }
    return { graph, page, editor, ids, read, actions: createWidthProfileActions(editor, nodes) }
  }

  test('sets and turns the profile of every selected stroke, a step each', () => {
    const { graph, editor, ids, read, actions } = lines()
    expect(read()).toEqual({ profile: 'UNIFORM', enabled: true })
    actions.setWidthProfile('WEDGE')
    expect(read()?.profile).toBe('WEDGE')
    const before = graph.getNode(ids[1])?.variableWidthPoints
    actions.flipWidthProfile()
    expect(read()?.profile).toBe('WEDGE')
    expect(graph.getNode(ids[1])?.variableWidthPoints).not.toEqual(before)
    editor.undoAction()
    expect(graph.getNode(ids[1])?.variableWidthPoints).toEqual(before)
    editor.undoAction()
    expect(read()?.profile).toBe('UNIFORM')
    editor.dispose()
  })

  test('says when widths differ, were set by hand, or cannot change', () => {
    const { graph, page, editor, ids, read } = lines()
    const byHand = [{ segmentId: 0, position: 0.3, ascent: 1, descent: 0 }]
    graph.updateNode(ids[0], { variableWidthPoints: byHand })
    expect(read()?.profile).toBe(MIXED)
    graph.updateNode(ids[1], { variableWidthPoints: byHand })
    expect(read()?.profile).toBe('CUSTOM')
    graph.updateNode(ids[1], { strokes: [{ ...DEFAULT_STROKE, dashPattern: [2, 2] }] })
    expect(read()?.enabled).toBe(false)
    const frame = graph.createNode('FRAME', page, { strokes: [{ ...DEFAULT_STROKE }] })
    ids.push(frame.id)
    expect(read()).toBeNull()
    editor.dispose()
  })

  test('changes and turns the stroke of a shape, except one that keeps its width', () => {
    const { graph, page, editor, ids, read, actions } = lines()
    const strokes = [{ ...DEFAULT_STROKE }]
    const make = (type: SceneNode['type'], props: Partial<SceneNode> = {}) =>
      graph.createNode(type, page, { width: 50, height: 50, strokes, ...props }).id
    ids.splice(0, 2, make('RECTANGLE'), make('ELLIPSE'), make('POLYGON'), make('STAR'))
    expect(read()).toEqual({ profile: 'UNIFORM', enabled: true })
    actions.setWidthProfile('TAPER')
    expect(read()?.profile).toBe('TAPER')
    actions.flipWidthProfile()
    expect(read()).toEqual({ profile: 'TAPER', enabled: true })
    expect(graph.getNode(ids[0])?.variableWidthPoints.map(({ ascent }) => ascent)).toEqual([
      0.125, 0.5
    ])
    const arcData = { startingAngle: 0, endingAngle: 2, innerRadius: 0 }
    const even = [
      make('RECTANGLE', { cornerRadius: 4 }),
      make('RECTANGLE', { independentStrokeWeights: true }),
      make('ELLIPSE', { arcData })
    ]
    for (const id of even) {
      ids.splice(0, ids.length, id)
      expect(read()).toEqual({ profile: 'UNIFORM', enabled: false })
    }
    editor.dispose()
  })
})
