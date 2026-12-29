import type { VectorNetwork } from '@open-pencil/scene-graph'
import { copyFills } from '@open-pencil/scene-graph/copy'
import { containsByWinding } from '@open-pencil/scene-graph/outline'
import type { Vector } from '@open-pencil/scene-graph/primitives'

import { DEFAULT_SHAPE_FILL } from '#core/constants'
import type { EditorContext, Tool } from '#core/editor/types'
import { nearestPointOnNetwork } from '#core/vector'
import { cutAcross, cutAtVertex, cutSegmentAt, type CutResult } from '#core/vector/cut'
import { faceOutlineAt, networkFaces, toggleFaceAt, type NetworkFaces } from '#core/vector/faces'

import type { VectorEditHistory } from './history'
import { editsHandlesOnly } from './limits'
import { getLiveNetwork, setNodeEditNetwork } from './network'
import type { CommitNodeEdit, NodeEditState } from './types'

/** How near a click has to be to a point or a segment, in screen pixels. */
const HIT_THRESHOLD = 8

type CutTarget = { point: Vector } & ({ vertex: number } | { segment: number; t: number })

/** The tools that only work on an open path: cutting it, painting its areas, and the lasso. */
export function createVectorEditToolActions(
  ctx: EditorContext,
  getNodeEditState: () => NodeEditState | null,
  history: VectorEditHistory,
  commit: CommitNodeEdit
) {
  /** The path a tool may change, or null while there is none or only its handles may move. */
  function editable(): NodeEditState | null {
    const es = getNodeEditState()
    return es && !editsHandlesOnly(ctx.state) ? es : null
  }

  function select(es: NodeEditState, vertices: Iterable<number>, segments: Iterable<number> = []) {
    es.selectedVertexIndices = new Set(vertices)
    es.selectedSegmentIndices = new Set(segments)
    es.selectedRegions = new Set()
    es.selectedHandles = new Set()
  }

  function cutTargetAt(es: NodeEditState, x: number, y: number): CutTarget | null {
    const reach = HIT_THRESHOLD / ctx.state.zoom
    let nearest: { vertex: number; distance: number } | null = null
    for (const [vertex, point] of es.vertices.entries()) {
      const distance = Math.hypot(point.x - x, point.y - y)
      if (distance <= reach && distance < (nearest?.distance ?? Infinity)) {
        nearest = { vertex, distance }
      }
    }
    if (nearest) {
      const { x: px, y: py } = es.vertices[nearest.vertex]
      return { vertex: nearest.vertex, point: { x: px, y: py } }
    }
    const hit = nearestPointOnNetwork(x, y, getLiveNetwork(es), reach)
    return hit && { segment: hit.segmentIndex, t: hit.t, point: { x: hit.x, y: hit.y } }
  }

  function applyCut(cut: (network: VectorNetwork) => CutResult | null): boolean {
    const es = editable()
    if (!es) return false
    const result = cut(getLiveNetwork(es))
    if (!result) return false
    history.begin(es)
    setNodeEditNetwork(es, result.network)
    select(es, result.points)
    es.toolOverlay = null
    commit(es)
    ctx.requestRender()
    return true
  }

  /** Cuts the open path at the point or the place on a segment under a canvas point. */
  function nodeEditCutAt(x: number, y: number): boolean {
    const es = editable()
    const target = es && cutTargetAt(es, x, y)
    if (!target) return false
    return applyCut((network) =>
      'vertex' in target
        ? cutAtVertex(network, target.vertex)
        : cutSegmentAt(network, target.segment, target.t)
    )
  }

  /** Cuts the open path along a line, leaving closed pieces where it crosses a filled area. */
  function nodeEditCutAcross(from: Vector, to: Vector): boolean {
    return applyCut((network) => cutAcross(network, from, to))
  }

  // Finding a path's areas is too much for every pointer move, so the last path's are kept.
  let known: {
    vertices: unknown
    segments: unknown
    regions: unknown
    faces: NetworkFaces
  } | null = null
  function facesOf(es: NodeEditState): NetworkFaces {
    const { vertices, segments, regions } = es
    if (known?.vertices !== vertices || known.segments !== segments || known.regions !== regions) {
      known = { vertices, segments, regions, faces: networkFaces(getLiveNetwork(es)) }
    }
    return known.faces
  }

  function layerFills(es: NodeEditState) {
    return ctx.graph.getNode(es.nodeId)?.fills ?? []
  }

  /**
   * Fills the enclosed area of the open path under a canvas point, or empties a filled one. A
   * layer without fills gets a shape's default one, in the same undo step.
   */
  function nodeEditPaintAt(x: number, y: number): boolean {
    const es = editable()
    if (!es) return false
    const layerFilled = layerFills(es).length > 0
    // The areas of the path as it is now: a point dragged since the last look moves in place.
    known = null
    const painted = toggleFaceAt(facesOf(es), { x, y }, layerFilled)
    if (!painted) return false
    history.begin(es)
    setNodeEditNetwork(es, painted.network)
    select(es, [])
    commit(es, painted.filled && !layerFilled ? { fills: copyFills([DEFAULT_SHAPE_FILL]) } : {})
    nodeEditToolHover('PAINT_BUCKET', x, y)
    ctx.requestRender()
    return true
  }

  /** Selects the points inside a closed outline, and the segments between them. */
  function nodeEditLasso(points: readonly Vector[], add: boolean): void {
    const es = getNodeEditState()
    if (!es) return
    es.toolOverlay = null
    const base = add ? [...es.selectedVertexIndices] : []
    const baseSegments = add ? [...es.selectedSegmentIndices] : []
    const inside = new Set(
      es.vertices.flatMap((vertex, index) =>
        containsByWinding([[...points]], 'EVENODD', vertex) ? [index] : []
      )
    )
    const between = es.segments.flatMap(({ start, end }, index) =>
      inside.has(start) && inside.has(end) ? [index] : []
    )
    const handlesOnly = editsHandlesOnly(ctx.state)
    select(es, [...base, ...inside], handlesOnly ? [] : [...baseSegments, ...between])
    ctx.requestRepaint()
  }

  /** Shows where the active tool would act at a canvas point. */
  function nodeEditToolHover(tool: Tool, x: number, y: number): void {
    const es = editable()
    if (!es) return
    if (tool === 'CUT') {
      const target = cutTargetAt(es, x, y)
      nodeEditShowTool(target && { kind: 'cut-point', point: target.point })
    } else if (tool === 'PAINT_BUCKET') {
      const area = faceOutlineAt(facesOf(es), { x, y }, layerFills(es).length > 0)
      nodeEditShowTool(area && { kind: 'area', outline: area.outline })
    } else nodeEditShowTool(null)
  }

  function nodeEditShowTool(overlay: NodeEditState['toolOverlay']): void {
    const es = getNodeEditState()
    if (!es || (!es.toolOverlay && !overlay)) return
    es.toolOverlay = overlay
    ctx.requestRepaint()
  }

  // What one tool showed under the pointer is not the next one's. Width points show, and stay
  // selected, only while the tool that changes them is in use.
  ctx.onEditorEvent('tool:changed', (tool) => {
    nodeEditShowTool(tool === 'VARIABLE_WIDTH' ? { kind: 'widths', added: null } : null)
    const es = getNodeEditState()
    if (es) es.selectedWidthPoints = new Set()
  })

  return {
    nodeEditCutAt,
    nodeEditCutAcross,
    nodeEditPaintAt,
    nodeEditLasso,
    nodeEditToolHover,
    nodeEditShowTool
  }
}
