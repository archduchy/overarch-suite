import type { Path } from '@open-pencil/canvaskit'
import type { SceneGraph, SceneNode } from '@open-pencil/scene-graph'
import { getNodeLocalMatrix } from '@open-pencil/scene-graph/coordinate'
import { isVisibleMask, maskRuns } from '@open-pencil/scene-graph/masks'
import Matrix from '@open-pencil/scene-graph/matrix'

import {
  baseShapePath,
  canContainFlattenableChildren,
  makeBooleanSourcePath,
  nodeHasVisibleFill,
  nodeHasVisibleStroke,
  placedPath
} from '#core/canvas/boolean'
import { unitedPath } from '#core/canvas/paths/union'
import type { SkiaRenderer } from '#core/canvas/renderer/skia'

/** The area layers cover, and the layers that have no outline to take. */
export interface Silhouette {
  path: Path | null
  skipped: string[]
}

function united(r: SkiaRenderer, paths: Path[]): Path | null {
  if (paths.length === 0) return null
  const whole = unitedPath(r, paths)
  for (const path of paths) path.delete()
  return whole
}

function common(r: SkiaRenderer, a: Path | null, b: Path | null): Path | null {
  const both = a && b ? r.ck.Path.MakeFromOp(a, b, r.ck.PathOp.Intersect) : null
  a?.delete()
  b?.delete()
  return both
}

class Outliner {
  readonly skipped: string[] = []

  constructor(
    private readonly r: SkiaRenderer,
    private readonly graph: SceneGraph
  ) {}

  /** The area of layers in the same parent, those a mask covers cut to it. */
  siblings(nodes: readonly SceneNode[], parent: number[]): Path | null {
    const [first] = maskRuns(nodes, isVisibleMask)
    const pieces = nodes.slice(0, first?.start ?? nodes.length).map((node) => this.of(node, parent))
    for (const { start, maskedStart, end } of maskRuns(nodes, isVisibleMask)) {
      const [mask, masked] = [nodes.slice(start, maskedStart), nodes.slice(maskedStart, end)].map(
        (some) => this.together(some.map((node) => this.of(node, parent)))
      )
      pieces.push(common(this.r, mask, masked))
    }
    return this.together(pieces)
  }

  private together(paths: readonly (Path | null)[]): Path | null {
    return united(
      this.r,
      paths.filter((path) => path !== null)
    )
  }

  private of(node: SceneNode, parent: number[]): Path | null {
    if (!node.visible) return null
    const matrix = Matrix.multiply(parent, getNodeLocalMatrix(node))
    if (canContainFlattenableChildren(node)) return this.container(node, matrix)
    const own = makeBooleanSourcePath(this.r, node, this.graph)
    if (!own) {
      this.skipped.push(node.name)
      return null
    }
    const placed = placedPath(this.r, own, matrix)
    own.delete()
    return placed
  }

  private container(node: SceneNode, matrix: number[]): Path | null {
    const inside = this.siblings(this.graph.getChildren(node.id), matrix)
    if (node.type === 'GROUP') return inside
    const box = () => {
      const own = baseShapePath(this.r, node)
      const placed = own && placedPath(this.r, own, matrix)
      own?.delete()
      return placed
    }
    const kept = node.clipsContent ? common(this.r, inside, box()) : inside
    const painted = nodeHasVisibleFill(node) || nodeHasVisibleStroke(node)
    return painted ? this.together([box(), kept]) : kept
  }
}

/** What layers of one parent cover together, in that parent's coordinates. */
export function silhouetteOf(
  r: SkiaRenderer,
  graph: SceneGraph,
  nodes: readonly SceneNode[]
): Silhouette {
  const outliner = new Outliner(r, graph)
  const path = outliner.siblings(nodes, Matrix.identity())
  return { path, skipped: outliner.skipped }
}
