import type { Path } from '@open-pencil/canvaskit'
import type { SceneGraph, SceneNode, VectorNetwork } from '@open-pencil/scene-graph'
import { darkened, faded, lightened, mixColors, saturated } from '@open-pencil/scene-graph/color'
import { WHITE } from '@open-pencil/scene-graph/constants'
import Matrix from '@open-pencil/scene-graph/matrix'
import type { Color, Vector } from '@open-pencil/scene-graph/primitives'

import { makeBooleanSourcePath, placedPath } from '#core/canvas/boolean'
import { tidyNetwork } from '#core/canvas/paths/tidy'
import type { SkiaRenderer } from '#core/canvas/renderer/skia'
import { BLACK } from '#core/constants'
import { ToolRefusedError } from '#core/tools/schema'

import { outlineIn, putInside, type InsideShape } from './inside'
import { addDrawing, drawnOn, solidFill } from './layers'
import { lightOn } from './lines'
import { isDrawnPart, markedPart } from './parts'

/** How far each part reaches in from the edge, as a share of the shape's smaller side; 0 for none. */
export interface Shading {
  from: number
  shadow: number
  deep: number
  bounce: number
  rim: number
  colors: Partial<ShadingColors>
  /** How far the edges of the parts blur, in pixels. */
  soft: number
}

export interface ShadingColors {
  shadow: Color
  deep: Color
  bounce: Color
  rim: Color
}

type Part = keyof ShadingColors

const NAMES: Record<Part, string> = {
  shadow: 'Shadow',
  deep: 'Deep shadow',
  bounce: 'Bounce light',
  rim: 'Rim light'
}

/** Shades of the shape's own color, or see-through black and white over anything else. */
function colorsFor({ fills }: SceneNode): ShadingColors {
  const fill = fills.findLast(({ visible }) => visible)
  if (fill?.type !== 'SOLID')
    return {
      shadow: faded(BLACK, 72),
      deep: faded(BLACK, 72),
      bounce: faded(WHITE, 65),
      rim: faded(WHITE, 40)
    }
  const { color } = fill
  const shadow = saturated(darkened(color, 26), 12)
  return {
    shadow,
    deep: saturated(darkened(color, 44), 8),
    bounce: mixColors(shadow, lightened(color, 30), 55),
    rim: lightened(color, 62)
  }
}

/** The part of a shape a copy of it, moved by a distance towards or away from the light, leaves. */
class ShiftedShape {
  readonly #size: number

  constructor(
    private readonly r: SkiaRenderer,
    private readonly path: Path,
    /** The way to the light, one long. */
    private readonly toLight: Vector
  ) {
    const [left, top, right, bottom] = path.computeTightBounds()
    this.#size = Math.min(right - left, bottom - top)
  }

  #moved(share: number): Path {
    const by = share * this.#size
    return placedPath(
      this.r,
      this.path,
      Matrix.translated(this.toLight.x * by, this.toLight.y * by)
    )
  }

  #tidy(path: Path | null): VectorNetwork | null {
    if (!path) return null
    const network = path.isEmpty() ? null : tidyNetwork(this.r, path)
    path.delete()
    return network && network.regions.length > 0 ? network : null
  }

  /** As deep as `share` of the shape's size, on the side away from the light, or on the lit one. */
  edge(share: number): VectorNetwork | null {
    const moved = this.#moved(share)
    const left = this.r.ck.Path.MakeFromOp(this.path, moved, this.r.ck.PathOp.Difference)
    moved.delete()
    return this.#tidy(left)
  }

  /** The same with a stretch of `gap` before it, next to the shape's edge. */
  band(gap: number, share: number): VectorNetwork | null {
    const { ck } = this.r
    const [near, far] = [this.#moved(gap), this.#moved(gap + share)]
    const within = ck.Path.MakeFromOp(this.path, near, ck.PathOp.Intersect)
    const band = within && ck.Path.MakeFromOp(within, far, ck.PathOp.Difference)
    for (const path of [near, far, within]) path?.delete()
    return this.#tidy(band)
  }
}

/** Light that comes back from the ground stays off the edge by this share of its width. */
const BOUNCE_GAP = 0.8

function shapesOf(shape: ShiftedShape, { shadow, deep, bounce, rim }: Shading) {
  const parts: [Part, VectorNetwork | null][] = [
    ['shadow', shadow > 0 ? shape.edge(shadow) : null],
    ['deep', deep > 0 ? shape.edge(deep) : null],
    ['bounce', bounce > 0 ? shape.band(bounce * BOUNCE_GAP, bounce) : null],
    ['rim', rim > 0 ? shape.edge(-rim) : null]
  ]
  return parts.flatMap(([part, network]) => (network ? [{ part, network }] : []))
}

/** Shades a shape for a light, as vectors inside it that stay editable; a second call replaces them. */
export function shadeShape(
  graph: SceneGraph,
  renderer: SkiaRenderer,
  node: SceneNode,
  shading: Shading
): { opened: InsideShape; parts: SceneNode[] } {
  const opened = putInside(graph, node, [])
  const { inside } = opened
  const shape = outlineIn(graph, opened)
  const path = makeBooleanSourcePath(renderer, shape, graph)
  if (!path) throw new ToolRefusedError(`"${shape.name}" shows no outline to shade`)
  const from = (lightOn(graph, shape, shading.from) * Math.PI) / 180
  const moved = new ShiftedShape(renderer, path, { x: Math.sin(from), y: -Math.cos(from) })
  const shapes = shapesOf(moved, shading)
  path.delete()
  if (shapes.length === 0) throw new ToolRefusedError('Nothing to draw: every part is 0')
  for (const old of graph.getChildren(inside.id))
    if (isDrawnPart(old, 'SHADING')) graph.deleteNode(old.id)
  const colors = { ...colorsFor(shape), ...shading.colors }
  const group = graph.createNode('GROUP', inside.id, {
    name: 'Shading',
    pluginData: markedPart([], 'SHADING')
  })
  // Right over the mask, below what else was drawn in the shape.
  graph.insertChildAt(group.id, inside.id, 1)
  const parts = shapes.map(({ part, network }) =>
    addDrawing(graph, { parentId: group.id }, drawnOn(graph, shape, group.id, network), {
      name: NAMES[part],
      fills: [solidFill({ ...colors[part], a: 1 }, colors[part].a)],
      ...(shading.soft > 0 && {
        effects: [
          {
            type: 'LAYER_BLUR',
            color: BLACK,
            offset: { x: 0, y: 0 },
            radius: shading.soft,
            spread: 0,
            visible: true
          }
        ]
      })
    })
  )
  return { opened, parts }
}
