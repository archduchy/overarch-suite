import type { SceneGraph, SceneNode } from '@open-pencil/scene-graph'
import { getAxisAlignedBoundsInParent } from '@open-pencil/scene-graph/coordinate'
import type { Rect } from '@open-pencil/scene-graph/primitives'
import { maxOf, minOf } from '@open-pencil/std/arrays'

/** The flows auto layout can read off how layers are placed. */
export type FlowDirection = 'HORIZONTAL' | 'VERTICAL'

/** A layer and its box in its parent's own axes. */
export interface PlacedLayer {
  id: string
  box: Rect
}

/** The auto layout that comes closest to where layers already are. */
export interface InferredAutoLayout {
  /** The layers in the order the flow places them. */
  order: string[]
  fields: Pick<
    SceneNode,
    | 'layoutMode'
    | 'itemSpacing'
    | 'paddingTop'
    | 'paddingRight'
    | 'paddingBottom'
    | 'paddingLeft'
    | 'primaryAxisSizing'
    | 'counterAxisSizing'
    | 'primaryAxisAlign'
    | 'counterAxisAlign'
  >
}

type Axis = { start: 'x' | 'y'; size: 'width' | 'height' }
const ROW: Axis = { start: 'x', size: 'width' }
const COLUMN: Axis = { start: 'y', size: 'height' }

/** How far edges or centres may be apart and still count as lined up, as centring on whole pixels leaves them. */
const ALIGN_TOLERANCE = 0.5
/** Sizes and gaps closer than this are the same: 32-bit geometry a file saved is not exact. */
const PRECISION = 0.01

const centre = (box: Rect, axis: Axis) => box[axis.start] + box[axis.size] / 2
const end = (box: Rect, axis: Axis) => box[axis.start] + box[axis.size]
const crossOf = (axis: Axis) => (axis === ROW ? COLUMN : ROW)
/** A length without the noise mapping through matrices leaves. */
const tidy = (value: number) => Math.round(value * 1000) / 1000

/** Each layer with its box in the axes of the parent they share. */
export function placedLayers(
  graph: SceneGraph,
  nodes: readonly SceneNode[],
  parentId: string
): PlacedLayer[] {
  return nodes.map((node) => ({
    id: node.id,
    box: getAxisAlignedBoundsInParent([node], parentId, graph)
  }))
}

/**
 * Layers in Figma's order along the axis: by their centres on it, then on the other axis, so the
 * order they had never matters.
 */
function alongAxis(layers: readonly PlacedLayer[], axis: Axis): PlacedLayer[] {
  const cross = crossOf(axis)
  return layers.toSorted(
    (a, b) =>
      centre(a.box, axis) - centre(b.box, axis) || centre(a.box, cross) - centre(b.box, cross)
  )
}

/** The gap between each layer and the next along the axis; negative where they overlap on it. */
function gapsAlong(sorted: readonly PlacedLayer[], axis: Axis): number[] {
  return sorted.slice(1).map(({ box }, i) => box[axis.start] - end(sorted[i].box, axis))
}

/**
 * Figma lays the layers out in a row when they are further apart across than down, comparing the
 * smallest gap between neighbours on each axis, and in a column otherwise.
 */
function inferDirection(layers: readonly PlacedLayer[]): FlowDirection {
  if (layers.length < 2) return 'VERTICAL'
  const smallest = (axis: Axis) => minOf(gapsAlong(alongAxis(layers, axis), axis))
  return smallest(ROW) > smallest(COLUMN) ? 'HORIZONTAL' : 'VERTICAL'
}

/** Whether each layer starts and ends after the one before, as in a row of overlapping avatars. */
function advances(sorted: readonly PlacedLayer[], axis: Axis): boolean {
  return sorted
    .slice(1)
    .every(
      ({ box }, i) =>
        box[axis.start] > sorted[i].box[axis.start] && end(box, axis) > end(sorted[i].box, axis)
    )
}

/**
 * One gap for the layers: the one they share, or, when they are unevenly spaced, their average in
 * whole pixels, which keeps the first and last where they are. Layers overlapping in turn keep
 * overlapping; layers on top of one another say nothing about the gap, so it comes from the
 * neighbours that are apart, as in a grid, and is none without any.
 */
function inferGap(sorted: readonly PlacedLayer[], axis: Axis): number {
  const all = gapsAlong(sorted, axis)
  const gaps = advances(sorted, axis) ? all : all.filter((gap) => gap > 0)
  if (gaps.length === 0) return 0
  if (maxOf(gaps) - minOf(gaps) < PRECISION) return tidy(gaps[0])
  return Math.floor(gaps.reduce((sum, gap) => sum + gap, 0) / gaps.length)
}

/** How the layers line up across the flow: on their near edges, centres, or far edges. */
function inferAlignment(layers: readonly PlacedLayer[], cross: Axis): 'MIN' | 'CENTER' | 'MAX' {
  const linedUp = (place: (box: Rect) => number) => {
    const places = layers.map(({ box }) => place(box))
    return maxOf(places) - minOf(places) <= ALIGN_TOLERANCE
  }
  if (linedUp((box) => box[cross.start])) return 'MIN'
  if (linedUp((box) => centre(box, cross))) return 'CENTER'
  return linedUp((box) => end(box, cross)) ? 'MAX' : 'MIN'
}

/** The flow `mode` asks for, or the one the layers suggest, with the axis its gap is read along. */
function flowOf(layers: readonly PlacedLayer[], mode: FlowDirection | undefined) {
  const natural = inferDirection(layers)
  const direction = mode ?? natural
  const axis = direction === 'HORIZONTAL' ? ROW : COLUMN
  // A column turned into a row keeps its order and gap: across, its layers are on top of one another.
  const apart = gapsAlong(alongAxis(layers, axis), axis).every((gap) => gap >= 0)
  const read = direction === natural || apart ? axis : crossOf(axis)
  return { direction, axis, read }
}

/**
 * The auto layout that keeps layers closest to where they are in `room`, the frame's own box, as
 * Figma's Add auto layout does: its direction, order, and gap from how they are placed, its
 * alignment from how they line up, and its padding from the space around them. An axis hugs when
 * that comes to the frame's size, or when the layers no longer fit; otherwise the frame keeps its
 * size, as it does with no layers or ones reaching past its edges.
 */
export function inferAutoLayout(
  layers: readonly PlacedLayer[],
  room: Rect,
  options: {
    mode?: FlowDirection
    rtl?: boolean
    /** Room inside the frame's edges its strokes take, which padding comes after. */
    inset?: Record<'top' | 'right' | 'bottom' | 'left', number>
  } = {}
): InferredAutoLayout {
  const { direction, axis, read } = flowOf(layers, options.mode)
  const cross = crossOf(axis)
  const sorted = alongAxis(layers, read)
  const itemSpacing = inferGap(sorted, read)
  const inset = options.inset ?? { top: 0, right: 0, bottom: 0, left: 0 }
  const strokeRoom = (on: Axis) =>
    on === ROW ? inset.left + inset.right : inset.top + inset.bottom

  const around = (on: Axis) => {
    if (layers.length === 0) return { before: 0, after: 0 }
    return {
      before: minOf(layers.map(({ box }) => box[on.start])) - room[on.start],
      after: end(room, on) - maxOf(layers.map(({ box }) => end(box, on)))
    }
  }
  const padding = (space: number, stroke: number) => Math.max(0, tidy(space - stroke))
  const across = around(ROW)
  const down = around(COLUMN)
  const paddings = {
    paddingTop: padding(down.before, inset.top),
    paddingRight: padding(across.after, inset.right),
    paddingBottom: padding(down.after, inset.bottom),
    paddingLeft: padding(across.before, inset.left)
  }

  const sizing = (on: Axis, content: number) => {
    const space = around(on)
    const overflows = space.before < -PRECISION || space.after < -PRECISION
    if (layers.length === 0 || overflows) return 'FIXED'
    const pad =
      on === ROW
        ? paddings.paddingLeft + paddings.paddingRight
        : paddings.paddingTop + paddings.paddingBottom
    return content + pad + strokeRoom(on) > room[on.size] - PRECISION ? 'HUG' : 'FIXED'
  }
  const sizes = (on: Axis) => layers.map(({ box }) => box[on.size])
  const length =
    sizes(axis).reduce((sum, size) => sum + size, 0) + itemSpacing * Math.max(0, layers.length - 1)

  const order = sorted.map((layer) => layer.id)
  return {
    // A right-to-left row places its first layer at the right.
    order: options.rtl && direction === 'HORIZONTAL' && read === ROW ? order.toReversed() : order,
    fields: {
      layoutMode: direction,
      itemSpacing,
      ...paddings,
      primaryAxisSizing: sizing(axis, length),
      counterAxisSizing: sizing(cross, maxOf([0, ...sizes(cross)])),
      primaryAxisAlign: 'MIN',
      counterAxisAlign: inferAlignment(layers, cross)
    }
  }
}
