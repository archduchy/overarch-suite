import { uniq } from 'es-toolkit/array'

import type { Path } from '@open-pencil/canvaskit'
import type { SceneNode, VariableWidthPoint, VectorNetwork } from '@open-pencil/scene-graph'
import { getWorldMatrix } from '@open-pencil/scene-graph/coordinate'
import { overrideTarget } from '@open-pencil/scene-graph/instances'
import Matrix from '@open-pencil/scene-graph/matrix'
import type { Vector } from '@open-pencil/scene-graph/primitives'
import { sampledWidthPoints, widthNetwork } from '@open-pencil/scene-graph/stroke-widths'
import { hasRegionFills, transformVectorNetwork } from '@open-pencil/scene-graph/vector-network'

import { flattenSourcePath, placedPath } from '#core/canvas/boolean'
import {
  areaContains,
  COMBINE_FAILED,
  joinedAreas,
  shapeAreas,
  withoutAreas,
  type ShapeArea
} from '#core/canvas/filled-areas'
import { tidyNetwork } from '#core/canvas/paths/tidy'
import type { SkiaRenderer } from '#core/canvas/renderer/skia'
import { recordEdit } from '#core/editor/history/edit'
import { fitEnclosingGroupsWithUndo } from '#core/editor/structure/group/bounds'
import type { EditorContext } from '#core/editor/types'
import { createVectorLike } from '#core/editor/vector/replace'
import { isOpenVector } from '#core/vector/connectivity'
import { vectorChangesFromLocalPath, type VectorPathChanges } from '#core/vector/placement'

import { selectedNodesInSharedParent } from './selection'

const SHAPES: ReadonlySet<SceneNode['type']> = new Set([
  'VECTOR',
  'RECTANGLE',
  'ROUNDED_RECTANGLE',
  'ELLIPSE',
  'POLYGON',
  'STAR',
  'BOOLEAN_OPERATION'
])

/** How far apart a drag looks for areas, in screen pixels, so that a fast one skips none. */
const DRAG_STEP = 3

/** The most places looked at between two pointer moves. */
const MAX_STEPS = 400

/** How far a new edge may lie from a shape's own to be part of it, in the shape's pixels. */
const SAME_EDGE = 0.5

/** What a layer gets for its path, and the width points along it. */
interface NewPath {
  changes: VectorPathChanges
  points: VariableWidthPoint[]
}

/** The areas of the selected shapes, kept while neither changes. */
interface Areas {
  key: string
  layers: SceneNode[]
  areas: ShapeArea[]
}

/** A drag of the shape builder: the areas it has passed over, first one first. */
interface Pass {
  areas: Areas
  picked: Set<number>
  last: Vector
}

/**
 * Figma's Shape builder: the selected shapes are divided where they overlap, and a drag across
 * the areas joins them into one shape, or takes them away. What is left of each shape stays a
 * layer of its own.
 */
export function createShapeBuilderActions(ctx: EditorContext) {
  let known: Areas | null = null
  let pass: Pass | null = null

  function canBuildWith(node: SceneNode): boolean {
    if (!SHAPES.has(node.type) || !node.visible) return false
    // Areas of a vector painted apart would lose their own paints.
    if (node.vectorNetwork && hasRegionFills(node.vectorNetwork)) return false
    if (isOpenVector(node)) return false
    const target = overrideTarget(ctx.graph, node)
    return !(target && target.path.length > 0)
  }

  /** The shapes the tool works on among these layers, lowest first; they must share a parent. */
  function buildable(nodes: readonly SceneNode[]): SceneNode[] {
    const shapes = nodes.filter((node) => canBuildWith(node) && !node.locked)
    const shared = selectedNodesInSharedParent(ctx, shapes)
    if (!shared || shared.parent.type === 'BOOLEAN_OPERATION') return []
    const { topLevel, parent } = shared
    return topLevel.toSorted(
      (a, b) => parent.childIds.indexOf(a.id) - parent.childIds.indexOf(b.id)
    )
  }

  /** Whether these layers hold shapes for the shape builder to combine. */
  function canBuildShapes(nodes: readonly SceneNode[]): boolean {
    return buildable(nodes).length > 1
  }

  /** A layer's outline on the page, which the caller deletes. */
  function outlineOnPage(renderer: SkiaRenderer, node: SceneNode): Path | null {
    const path = flattenSourcePath(renderer, node, ctx.graph)
    if (!path) return null
    const placed = placedPath(renderer, path, getWorldMatrix(node, ctx.graph))
    path.delete()
    return placed
  }

  function currentAreas(): Areas | null {
    const renderer = ctx.getRenderer()
    if (!renderer) return null
    const key = [ctx.state.sceneVersion, ...ctx.state.selectedIds].join('|')
    if (known?.key === key) return known
    const layers: SceneNode[] = []
    const outlines: Path[] = []
    const selected = [...ctx.state.selectedIds].flatMap((id) => ctx.graph.getNode(id) ?? [])
    for (const node of buildable(selected)) {
      const outline = outlineOnPage(renderer, node)
      if (!outline) continue
      layers.push(node)
      outlines.push(outline)
    }
    known = { key, layers, areas: shapeAreas(renderer, outlines) }
    for (const outline of outlines) outline.delete()
    return known
  }

  function areaAt({ areas }: Areas, point: Vector): number {
    return areas.findIndex((area) => areaContains(area, point, 0.25 / ctx.state.zoom))
  }

  function show(areas: Areas | null, picked: Iterable<number>): void {
    const outlines = [...picked].flatMap((index) => areas?.areas[index]?.outline ?? [])
    const shown = ctx.state.shapeBuilder
    if (outlines.length === 0 && !shown) return
    if (shown?.length === outlines.length && outlines.every((outline, i) => outline === shown[i])) {
      return
    }
    ctx.state.shapeBuilder = outlines.length > 0 ? outlines : null
    ctx.requestRepaint()
  }

  /** Hatches the area under a canvas point, which a click would take. */
  function shapeBuilderHover(x: number, y: number): void {
    if (pass) return
    const areas = currentAreas()
    const area = areas ? areaAt(areas, { x, y }) : -1
    show(areas, area === -1 ? [] : [area])
  }

  /** Starts a drag; false when no area of the selected shapes is under the canvas point. */
  function shapeBuilderBegin(x: number, y: number): boolean {
    const areas = currentAreas()
    const area = areas ? areaAt(areas, { x, y }) : -1
    if (!areas || area === -1) return false
    pass = { areas, picked: new Set([area]), last: { x, y } }
    show(areas, pass.picked)
    return true
  }

  /** Adds the areas between the last canvas point of the drag and this one. */
  function shapeBuilderDrag(x: number, y: number): void {
    if (!pass) return
    const { areas, picked, last } = pass
    const reach = Math.hypot(x - last.x, y - last.y) * ctx.state.zoom
    const steps = Math.min(Math.max(Math.ceil(reach / DRAG_STEP), 1), MAX_STEPS)
    for (let step = 1; step <= steps; step++) {
      const t = step / steps
      const area = areaAt(areas, { x: last.x + (x - last.x) * t, y: last.y + (y - last.y) * t })
      if (area !== -1) picked.add(area)
    }
    pass.last = { x, y }
    show(areas, picked)
  }

  function shapeBuilderCancel(): void {
    pass = null
    show(null, [])
  }

  /**
   * `network`, drawn on the page, as the path of a layer placed as `like` is, with the widths
   * `like`'s stroke has along what is left of its own outline.
   */
  function pathLike(like: SceneNode, network: VectorNetwork): NewPath | null {
    const inverse = Matrix.invert(getWorldMatrix(like, ctx.graph))
    if (!inverse) return null
    const local = transformVectorNetwork(inverse, network)
    const own = widthNetwork(like)
    return {
      changes: vectorChangesFromLocalPath(like, local),
      points: own ? sampledWidthPoints(own, local, like.variableWidthPoints, SAME_EDGE) : []
    }
  }

  /** What a layer keeps without the `taken` part of the page, as its path; null for nothing. */
  function restOf(renderer: SkiaRenderer, node: SceneNode, taken: Path) {
    const outline = outlineOnPage(renderer, node)
    if (!outline) return COMBINE_FAILED
    const rest = withoutAreas(renderer, outline, taken)
    outline.delete()
    if (!rest || rest === COMBINE_FAILED) return rest
    return pathLike(node, rest) ?? COMBINE_FAILED
  }

  /** Whether the picked areas take all of a shape, by index, so that nothing is left of it. */
  function takesWhole({ areas }: Areas, picked: ReadonlySet<number>, shape: number): boolean {
    return areas.every((area, index) => !area.shapes.includes(shape) || picked.has(index))
  }

  /**
   * Ends the drag: the areas it passed over become one shape, which looks like the topmost shape
   * where the drag began, or with `subtract` they are taken away. One undo step. When a shape
   * cannot be worked out, false, and every layer stays as it was.
   */
  function shapeBuilderEnd(subtract = false): boolean {
    const renderer = ctx.getRenderer()
    const ended = pass
    shapeBuilderCancel()
    if (!ended || !renderer) return false
    const { areas, picked } = ended
    // Something else changed the shapes during the drag, such as a collaborator.
    if (currentAreas() !== areas) return false
    const taken = [...picked].map((index) => areas.areas[index])
    const touched = uniq(taken.flatMap(({ shapes }) => shapes)).toSorted((a, b) => a - b)
    // All of one shape and nothing else: it is joined already.
    if (!subtract && touched.length === 1 && takesWhole(areas, picked, touched[0])) return false
    const joined = joinedAreas(renderer, taken)
    const start = taken.at(0)?.shapes.at(-1)
    if (!joined || start === undefined) return false

    const rests = touched.map((index) => {
      const node = areas.layers[index]
      return {
        node,
        path: takesWhole(areas, picked, index) ? null : restOf(renderer, node, joined)
      }
    })
    const like = areas.layers[start]
    const made = subtract ? null : pathLike(like, tidyNetwork(renderer, joined))
    joined.delete()
    if (!subtract && !made) return false
    const kept = rests.flatMap(({ node, path }) =>
      path === COMBINE_FAILED ? [] : [{ node, path }]
    )
    if (kept.length < rests.length) return false

    const parentIds = new Set([like.parentId ?? ctx.state.currentPageId])
    const top = areas.layers[touched[touched.length - 1]]
    recordEdit(ctx, { label: 'Shape builder', selection: 'restore' }, () => {
      const selected = new Set(ctx.state.selectedIds)
      if (made) {
        const id = createVectorLike(ctx, like, made.changes, made.points)
        const siblings = ctx.graph.getNode(like.parentId ?? ctx.state.currentPageId)?.childIds ?? []
        // Over every shape it was made of, so none of what is left of them covers it.
        ctx.graph.insertChildAt(
          id,
          like.parentId ?? ctx.state.currentPageId,
          siblings.indexOf(top.id) + 1
        )
        selected.add(id)
      }
      for (const { node, path } of kept) {
        if (path && node.type === 'VECTOR') {
          const { changes, points } = path
          ctx.graph.updateNode(node.id, {
            ...changes,
            variableWidthPoints: points,
            cornerRadius: 0
          })
          continue
        }
        if (path) selected.add(createVectorLike(ctx, node, path.changes, path.points))
        selected.delete(node.id)
        ctx.graph.deleteNode(node.id)
      }
      ctx.setSelectedIds(selected)
      ctx.runLayoutForParents(parentIds)
      fitEnclosingGroupsWithUndo(ctx, parentIds)
    })
    ctx.requestRender()
    return true
  }

  return {
    canBuildShapes,
    shapeBuilderHover,
    shapeBuilderBegin,
    shapeBuilderDrag,
    shapeBuilderEnd,
    shapeBuilderCancel
  }
}
