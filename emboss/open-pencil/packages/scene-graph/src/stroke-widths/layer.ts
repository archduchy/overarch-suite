import { lineStrokeEnds } from '../arrow-caps'
import { vectorStrokeMode } from '../geometry'
import type { PathSink } from '../paths/sink'
import type { PolygonOutlineCommand } from '../polygon'
import type { SceneNode, Stroke, StrokeCap, VectorNetwork } from '../types'
import { addWidthOutline, type WidthOutlineOptions, type WidthOutlineStyle } from './outline'
import { shapeNetwork, type ShapeOutlineFields } from './shape'

/** The layer fields that say which path its width points lie on. */
export type WidthPathFields = Pick<SceneNode, 'type' | 'vectorNetwork'> & ShapeOutlineFields

/** The layer fields a stroke that changes width is drawn from. */
export type VaryingStrokeNode = WidthPathFields &
  Pick<
    SceneNode,
    | 'variableWidthPoints'
    | 'strokeCap'
    | 'strokeJoin'
    | 'strokeMiterLimit'
    | 'fills'
    | 'strokeGeometry'
  >

/** The outline of a stroke that changes width, for nonzero winding to fill. */
export interface VaryingStrokeOutline {
  /** What is drawn as it is. */
  centred: PolygonOutlineCommand[]
  /**
   * The strokes around the layer's regions when they lie inside or outside them: they reach as far
   * on both sides as the stroke is wide in all, for the regions to cut. Empty when centred.
   */
  sided: PolygonOutlineCommand[]
}

function commandSink(commands: PolygonOutlineCommand[]): PathSink {
  return {
    moveTo: (x, y) => commands.push({ type: 'M', x, y }),
    lineTo: (x, y) => commands.push({ type: 'L', x, y }),
    cubicTo: (x1, y1, x2, y2, x, y) => commands.push({ type: 'C', x1, y1, x2, y2, x, y }),
    close: () => commands.push({ type: 'Z' })
  }
}

/** A line as the path its width points lie on: one segment along its length. */
export function lineNetwork(line: Pick<SceneNode, 'width' | 'height'>): VectorNetwork {
  return straightNetwork({ x: 0, y: 0 }, { x: line.width, y: line.height })
}

function straightNetwork(
  start: VectorNetwork['vertices'][number],
  end: VectorNetwork['vertices'][number]
): VectorNetwork {
  const still = { x: 0, y: 0 }
  return {
    vertices: [start, end],
    segments: [{ start: 0, end: 1, tangentStart: still, tangentEnd: still }],
    regions: []
  }
}

/** The path a layer's width points lie on, for the layers that can have them. */
export function widthNetwork(node: WidthPathFields): VectorNetwork | null {
  if (node.type === 'LINE') return lineNetwork(node)
  return node.type === 'VECTOR' ? node.vectorNetwork : shapeNetwork(node)
}

/**
 * The outline of `stroke` on a layer it changes width along (`strokeVaries`), in its own axes. With
 * a `coarseness` above 1 its curves may stray that many times further from the stroke's edges,
 * which takes fewer of them.
 */
export function varyingStrokeOutline(
  node: VaryingStrokeNode,
  stroke: Stroke,
  coarseness = 1
): VaryingStrokeOutline {
  const outline: VaryingStrokeOutline = { centred: [], sided: [] }
  const cap = stroke.cap ?? node.strokeCap
  const style: WidthOutlineStyle = {
    weight: stroke.weight,
    cap,
    join: stroke.join ?? node.strokeJoin,
    miterLimit: node.strokeMiterLimit
  }
  const add = (
    into: PolygonOutlineCommand[],
    network: VectorNetwork,
    options?: WidthOutlineOptions
  ) =>
    addWidthOutline(commandSink(into), network, node.variableWidthPoints, style, {
      ...options,
      coarseness
    })

  if (node.type === 'LINE') {
    // A line's stroke lies to one side of it, its ends drawn in by their caps.
    const plain: StrokeCap = cap === 'ROUND' || cap === 'SQUARE' ? cap : 'NONE'
    const { start, end } = lineStrokeEnds(node.width, node.height, stroke.weight, plain)
    add(outline.centred, straightNetwork(start, end))
    return outline
  }
  const network = widthNetwork(node)
  if (!network) return outline
  const enclosed = new Set(network.regions.flatMap((region) => region.loops.flat()))
  // Corners are rounded where a stroke of one width has them rounded.
  if (vectorStrokeMode(node, network, stroke, 'NONE') !== 'runs') {
    const around = new Set(
      network.segments.flatMap(({ start, end }, index) => (enclosed.has(index) ? [start, end] : []))
    )
    style.cornerRadii = (vertex) =>
      around.has(vertex) ? 0 : (network.vertices[vertex].cornerRadius ?? node.cornerRadius)
  }
  if (stroke.align === 'CENTER' || enclosed.size === 0) {
    add(outline.centred, network)
    return outline
  }
  const isEnclosed = (run: { segments: readonly number[] }) =>
    run.segments.every((index) => enclosed.has(index))
  add(outline.sided, network, { include: isEnclosed, bothSides: true })
  add(outline.centred, network, { include: (run) => !isEnclosed(run) })
  return outline
}
