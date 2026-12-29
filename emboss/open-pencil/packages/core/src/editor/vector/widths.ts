import type { VariableWidthPoint, VectorNetwork } from '@open-pencil/scene-graph'
import { getWorldMatrix } from '@open-pencil/scene-graph/coordinate'
import type { Vector } from '@open-pencil/scene-graph/primitives'
import {
  anchoringWidthPoints,
  MAX_SIDE_WIDTH,
  MAX_WIDTH_POINTS,
  movedWidthPoint,
  segmentsAlongPath,
  widthOnSegment,
  type StrokeSides
} from '@open-pencil/scene-graph/stroke-widths'

import type { EditorContext } from '#core/editor/types'
import { nearestPlace, pointOnSegment, type NetworkPlace } from '#core/vector'
import { varyingWeight, widthHandles } from '#core/vector/width-handles'

import type { VectorEditHistory } from './history'
import { editsHandlesOnly } from './limits'
import { getLiveNetwork } from './network'
import type { NodeEditState } from './types'

/** How near a press has to be to a handle or the path, in screen pixels. */
const HIT_THRESHOLD = 8

/** How near a segment's ends and middle a width point goes to them, in screen pixels. */
const SNAP_THRESHOLD = 6

/** The places on a segment that width points snap to. */
const SNAP_POSITIONS = [0, 1, 0.5]

/** What a press of the Variable width tool took hold of, until its release. */
interface WidthPress {
  es: NodeEditState
  network: VectorNetwork
  points: VariableWidthPoint[]
  /** The full width on the page, negative where the layer mirrors its path. */
  weight: number
  index: number
  /** The side whose handle was pressed; null for the point itself, which goes along the path. */
  side: keyof StrokeSides | null
  from: Vector
  /** The segments of the path the point lies on. */
  segments: readonly number[]
}

export interface WidthDragOptions {
  /** Changes only the side whose handle is held. */
  oneSide?: boolean
  /** Lets the point rest anywhere along the path. */
  free?: boolean
}

/** The Variable width tool: what it shows, takes hold of, and changes on the open path. */
export function createVectorEditWidthActions(
  ctx: EditorContext,
  getNodeEditState: () => NodeEditState | null,
  history: VectorEditHistory
) {
  let press: WidthPress | null = null

  /** The open path, when its stroke can change width. */
  function subject() {
    const es = getNodeEditState()
    const node = es && ctx.graph.getNode(es.nodeId)
    if (!node || editsHandlesOnly(ctx.state)) return null
    const network = getLiveNetwork(es)
    const weight = varyingWeight(node, network, getWorldMatrix(node, ctx.graph))
    return weight === null ? null : { es, network, weight }
  }

  /** The handle of a width point nearest a canvas point, within reach. */
  function handleAt(
    { es, network, weight }: NonNullable<ReturnType<typeof subject>>,
    x: number,
    y: number
  ): Pick<WidthPress, 'index' | 'side'> | null {
    let reach = HIT_THRESHOLD / ctx.state.zoom
    let nearest: Pick<WidthPress, 'index' | 'side'> | null = null
    for (const [index, point] of es.widthPoints.entries()) {
      const handles = widthHandles(network, point, weight, ctx.state.zoom)
      if (!handles) continue
      for (const side of [null, 'ascent', 'descent'] as const) {
        const { x: hx, y: hy } = handles[side ?? 'at']
        const distance = Math.hypot(hx - x, hy - y)
        if (distance > reach) continue
        reach = distance
        nearest = { index, side }
      }
    }
    return nearest
  }

  /** The place on some of the path's segments under a canvas point, at a segment's ends or middle when near. */
  function placeAt(
    network: VectorNetwork,
    segments: readonly number[],
    x: number,
    y: number,
    reach: number,
    free: boolean
  ): NetworkPlace | null {
    const place = nearestPlace(network, segments, { x, y }, reach)
    if (!place || free) return place
    const at = pointOnSegment(network, place.segmentId, place.position)
    const snapped = SNAP_POSITIONS.find((position) => {
      const stop = pointOnSegment(network, place.segmentId, position)
      return Math.hypot(stop.x - at.x, stop.y - at.y) <= SNAP_THRESHOLD / ctx.state.zoom
    })
    return { segmentId: place.segmentId, position: snapped ?? place.position }
  }

  /** The width point a press on the path would add. */
  function newPointAt(
    { es, network }: NonNullable<ReturnType<typeof subject>>,
    x: number,
    y: number,
    free: boolean
  ): VariableWidthPoint | null {
    const reach = HIT_THRESHOLD / ctx.state.zoom
    const place = placeAt(network, [...network.segments.keys()], x, y, reach, free)
    const sides = place && widthOnSegment(network, es.widthPoints, place.segmentId, place.position)
    return sides && { ...place, ...sides }
  }

  /** Shows the handles of the open path's width points, and the point a press would add. */
  function nodeEditWidthHover(x: number, y: number, free = false): void {
    const on = subject()
    if (!on) return
    const added = handleAt(on, x, y) ? null : newPointAt(on, x, y, free)
    on.es.toolOverlay = { kind: 'widths', added }
    ctx.requestRepaint()
  }

  /**
   * Takes hold of the width point or handle under a canvas point, or adds a point to the path
   * there, for `nodeEditDragWidth` to move. False where there is neither, which clears the
   * selected width points. `add` keeps the ones selected, or lets go of the one pressed.
   */
  function nodeEditPressWidth(x: number, y: number, { add = false, free = false } = {}): boolean {
    press = null
    const on = subject()
    if (!on) return false
    const { es, network, weight } = on
    es.selectedVertexIndices = new Set()
    es.selectedSegmentIndices = new Set()
    es.selectedRegions = new Set()
    es.selectedHandles = new Set()
    es.toolOverlay = { kind: 'widths', added: null }
    ctx.requestRepaint()

    let hit = handleAt(on, x, y)
    if (!hit) {
      const point = newPointAt(on, x, y, free)
      const anchors = point
        ? anchoringWidthPoints(network, es.widthPoints, point.segmentId, point.position)
        : []
      if (!point || es.widthPoints.length + anchors.length >= MAX_WIDTH_POINTS) {
        if (!add) es.selectedWidthPoints = new Set()
        return false
      }
      history.begin(es)
      es.widthPoints = [...es.widthPoints, ...anchors, point]
      hit = { index: es.widthPoints.length - 1, side: null }
    } else history.begin(es)

    if (add && es.selectedWidthPoints.has(hit.index)) {
      es.selectedWidthPoints = new Set([...es.selectedWidthPoints].filter((i) => i !== hit.index))
      return true
    }
    if (add) es.selectedWidthPoints = new Set([...es.selectedWidthPoints, hit.index])
    else if (!es.selectedWidthPoints.has(hit.index)) es.selectedWidthPoints = new Set([hit.index])
    const points = es.widthPoints
    const segments = segmentsAlongPath(network, points[hit.index].segmentId)
    press = { es, network, points, weight, ...hit, from: { x, y }, segments }
    return true
  }

  /**
   * Moves what the last press took hold of: a side's handle widens or narrows the selected width
   * points, on both sides unless `oneSide`, and the point itself goes along its path.
   */
  function nodeEditDragWidth(x: number, y: number, options: WidthDragOptions = {}): void {
    if (!press || getNodeEditState() !== press.es) return
    const { es, side } = press
    es.widthPoints = side
      ? widened(press, side, { x, y }, options.oneSide ?? false)
      : slid(press, { x, y }, options.free ?? false)
    ctx.requestRepaint()
  }

  function widened(
    { es, network, points, weight, index, from }: WidthPress,
    side: keyof StrokeSides,
    to: Vector,
    oneSide: boolean
  ): VariableWidthPoint[] {
    const handles = widthHandles(network, points[index], weight, ctx.state.zoom)
    if (!handles) return points
    const { outward } = handles
    const away = (to.x - from.x) * outward.x + (to.y - from.y) * outward.y
    const wider = (side === 'ascent' ? away : -away) / Math.abs(weight)
    const resized = (width: number) => Math.min(Math.max(width + wider, 0), MAX_SIDE_WIDTH)
    return points.map((point, at) => {
      if (!es.selectedWidthPoints.has(at)) return point
      if (oneSide) return { ...point, [side]: resized(point[side]) }
      return { ...point, ascent: resized(point.ascent), descent: resized(point.descent) }
    })
  }

  function slid(
    { es, network, points, index, segments }: WidthPress,
    to: Vector,
    free: boolean
  ): VariableWidthPoint[] {
    const place = placeAt(network, segments, to.x, to.y, Infinity, free)
    const moved = place && movedWidthPoint(network, points[index], place.segmentId, place.position)
    return moved ? points.with(index, moved) : es.widthPoints
  }

  return { nodeEditWidthHover, nodeEditPressWidth, nodeEditDragWidth }
}
