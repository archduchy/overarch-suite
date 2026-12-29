import type { HandleMirroring } from '@open-pencil/scene-graph'
import type { Vector } from '@open-pencil/scene-graph/primitives'

import type { EditorContext } from '#core/editor/types'
import type { VectorEditHistory } from '#core/editor/vector/history'
import { getLiveNetwork } from '#core/editor/vector/network'
import type { NodeEditState } from '#core/editor/vector/types'
import {
  bendClickHandles,
  findAllHandles,
  findOppositeHandle,
  mirrorHandle,
  pointsOfSelection,
  vectorHandleId
} from '#core/vector'

import { constrainContinuousTangent } from './continuous'

type GetNodeEditState = () => NodeEditState | null

export function createVectorEditHandleActions(
  ctx: EditorContext,
  getNodeEditState: GetNodeEditState,
  history: VectorEditHistory
) {
  function nodeEditSetHandle(
    segmentIndex: number,
    tangentField: 'tangentStart' | 'tangentEnd',
    newTangent: Vector,
    options?: {
      breakMirroring?: boolean
      continuous?: boolean
      lockDirection?: boolean
    }
  ) {
    const es = getNodeEditState()
    if (!es) return
    const seg = es.segments[segmentIndex]

    const breakMirroring = options?.breakMirroring ?? false
    const continuous = options?.continuous ?? false
    const lockDirection = options?.lockDirection ?? false
    const vertexIndex = tangentField === 'tangentStart' ? seg.start : seg.end
    const vertex = es.vertices[vertexIndex]
    const live = getLiveNetwork(es)

    const all = findAllHandles(live, vertexIndex)
    const active = all.find(
      (h) => h.segmentIndex === segmentIndex && h.tangentField === tangentField
    )

    let applied = { x: newTangent.x, y: newTangent.y }
    if (continuous && active) {
      applied =
        constrainContinuousTangent(
          es,
          newTangent,
          active,
          all,
          seg,
          tangentField,
          vertexIndex,
          vertex
        ) ?? applied
    }

    seg[tangentField] = applied
    const mode = vertex.handleMirroring ?? 'NONE'
    if (lockDirection && mode === 'NONE') {
      seg[tangentField] = { x: newTangent.x, y: newTangent.y }
      ctx.requestRepaint()
      return
    }
    if (breakMirroring) {
      vertex.handleMirroring = 'NONE'
      ctx.requestRepaint()
      return
    }
    if (mode === 'NONE') {
      ctx.requestRepaint()
      return
    }

    const opposite = findOppositeHandle(live, vertexIndex, segmentIndex)
    if (!opposite) {
      ctx.requestRepaint()
      return
    }

    const oppositeSeg = es.segments[opposite.segmentIndex]
    const oppositeCurrent = oppositeSeg[opposite.tangentField]
    const oppositeLength =
      mode === 'ANGLE' ? Math.hypot(oppositeCurrent.x, oppositeCurrent.y) : undefined
    const mirrored = mirrorHandle(applied, mode, oppositeLength)
    if (mirrored) {
      oppositeSeg[opposite.tangentField] = mirrored
    }
    ctx.requestRepaint()
  }

  function nodeEditBendHandle(
    vertexIndex: number,
    dx: number,
    dy: number,
    independent: boolean,
    targetSegmentIndex: number | null,
    targetTangentField: 'tangentStart' | 'tangentEnd' | null
  ) {
    const es = getNodeEditState()
    if (!es) return
    if (targetSegmentIndex == null || targetTangentField == null) return
    const live = getLiveNetwork(es)
    const handles = findAllHandles(live, vertexIndex)
    if (handles.length === 0) return

    const effectiveTargets = handles.filter(
      (h) => h.segmentIndex === targetSegmentIndex && h.tangentField === targetTangentField
    )
    if (effectiveTargets.length === 0) return

    const primary = { x: dx, y: dy }
    const opposite = independent ? { x: dx, y: dy } : { x: -dx, y: -dy }

    const first = effectiveTargets[0]
    es.segments[first.segmentIndex][first.tangentField] = primary
    for (let i = 1; i < effectiveTargets.length; i++) {
      const h = effectiveTargets[i]
      es.segments[h.segmentIndex][h.tangentField] = primary
    }
    if (!independent) {
      for (const h of handles) {
        if (effectiveTargets.includes(h)) continue
        es.segments[h.segmentIndex][h.tangentField] = opposite
      }
    }

    es.vertices[vertexIndex].handleMirroring = independent ? 'NONE' : 'ANGLE_AND_LENGTH'
    ctx.requestRepaint()
  }

  /** A click with the Bend tool: a corner gets smooth handles, a curved point becomes a corner. */
  function nodeEditBendClick(vertexIndex: number) {
    const es = getNodeEditState()
    if (!es) return
    const click = bendClickHandles(getLiveNetwork(es), vertexIndex)
    if (!click) return
    history.begin(es)
    for (const h of click.handles) es.segments[h.segmentIndex][h.tangentField] = h.tangent
    es.vertices[vertexIndex].handleMirroring = click.mirroring
    ctx.requestRepaint()
  }

  /**
   * Sets how the handles of the selected points, and of the points whose handles are selected,
   * follow each other, and lines them up to match, the other handle to a selected one. A corner
   * asked to mirror gets smooth handles first.
   */
  function nodeEditSetMirroring(mode: HandleMirroring) {
    const es = getNodeEditState()
    if (!es) return
    const points = pointsOfSelection(es.selectedVertexIndices, es.selectedHandles, es.segments)
    if (points.size === 0) return
    history.begin(es)
    for (const vertexIndex of points) {
      const vertex = es.vertices.at(vertexIndex)
      if (!vertex) continue
      es.vertices[vertexIndex] = { ...vertex, handleMirroring: mode }
      if (mode !== 'NONE') alignHandles(es, vertexIndex, mode)
    }
    ctx.requestRender()
  }

  function alignHandles(es: NodeEditState, vertexIndex: number, mode: HandleMirroring) {
    const live = getLiveNetwork(es)
    const handles = findAllHandles(live, vertexIndex)
    const tangent = (h: (typeof handles)[number]) => es.segments[h.segmentIndex][h.tangentField]
    const isOut = (h: (typeof handles)[number]) => Math.hypot(tangent(h).x, tangent(h).y) > 0
    const isSelected = (h: (typeof handles)[number]) =>
      es.selectedHandles.has(vectorHandleId(h.segmentIndex, h.tangentField))
    const first = handles.find((h) => isOut(h) && isSelected(h)) ?? handles.find(isOut)
    if (!first) {
      for (const h of bendClickHandles(live, vertexIndex)?.handles ?? [])
        es.segments[h.segmentIndex][h.tangentField] = h.tangent
      return
    }
    const other = handles.find((h) => h !== first)
    if (handles.length !== 2 || !other) return
    const length = isOut(other) ? Math.hypot(tangent(other).x, tangent(other).y) : undefined
    const mirrored = mirrorHandle(tangent(first), mode, length)
    if (mirrored) es.segments[other.segmentIndex][other.tangentField] = mirrored
  }

  return { nodeEditSetHandle, nodeEditBendHandle, nodeEditBendClick, nodeEditSetMirroring }
}
