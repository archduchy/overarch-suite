import { pick } from 'es-toolkit/object'

import type { SceneNode, VariableWidthPoint, VectorNetwork } from '@open-pencil/scene-graph'
import { cloneVectorNetwork } from '@open-pencil/scene-graph/copy'
import { computeAccurateBounds } from '@open-pencil/scene-graph/geometry'
import { overrideTarget } from '@open-pencil/scene-graph/instances'
import Matrix from '@open-pencil/scene-graph/matrix'
import type { Vector } from '@open-pencil/scene-graph/primitives'
import {
  refittedWidthPoints,
  sampledWidthPoints,
  widthNetwork
} from '@open-pencil/scene-graph/stroke-widths'
import { transformVectorNetwork } from '@open-pencil/scene-graph/vector-network'

import { offsetNetwork, offsetSource, type OffsetJoin } from '#core/canvas/offset-path'
import type { SkiaRenderer } from '#core/canvas/renderer/skia'
import { recordEdit } from '#core/editor/history/edit'
import { fitEnclosingGroupsWithUndo } from '#core/editor/structure/group/bounds'
import type { EditorContext } from '#core/editor/types'
import {
  redrawnWithWidths,
  rewrittenWidthPoints,
  type WidenedPath
} from '#core/vector/carried-widths'
import { vectorChangesFromLocalPath, type VectorPathChanges } from '#core/vector/placement'
import { simplifyNetwork } from '#core/vector/simplify'

import { createVectorLike } from './replace'

export type { OffsetJoin }

/** A command that changes whole paths by an amount: Offset path or Simplify path. */
export type PathAdjustmentKind = 'offset' | 'simplify'

/**
 * How far to adjust. An offset is in pixels, outward when positive; a simplification is a
 * percentage of how much detail to give up, from 0 to 100.
 */
export interface PathAdjustmentAmount {
  amount: number
  /** How an offset turns corners; mitered unless given. */
  join?: OffsetJoin
}

/**
 * An Offset path or Simplify path being tried out. Each `update` starts over from the paths as
 * they were, and all of them together are one undo step.
 */
export interface PathAdjustment {
  readonly kind: PathAdjustmentKind
  /**
   * Whether it can still be changed: another edit, an undo, or another document ends it, leaving
   * the paths as they are.
   */
  isActive: () => boolean
  /**
   * Shows the paths adjusted by this much. False when the session is over, or when a path would
   * vanish, as one narrower than an inward offset does; that path keeps its outline.
   */
  update: (to: PathAdjustmentAmount) => boolean
  /** Puts the paths back as they were. */
  cancel: () => void
}

const LABELS = { offset: 'Offset path', simplify: 'Simplify path' } as const

const SHAPES: ReadonlySet<SceneNode['type']> = new Set([
  'VECTOR',
  'RECTANGLE',
  'ROUNDED_RECTANGLE',
  'ELLIPSE',
  'POLYGON',
  'STAR',
  'LINE',
  'BOOLEAN_OPERATION'
])

/** The part of a path's diagonal that simplifying it fully may stray by. */
const FULL_SIMPLIFICATION = 0.1

/** A layer being adjusted: as it was, its path in its own axes, and what it is now. */
interface Subject {
  original: SceneNode
  source: VectorNetwork
  /** The layer it is now: a shape becomes a vector the first time it changes. */
  id: string
  /** Where the box of the path it has now starts, in the original's axes. */
  origin: Vector
}

/** The fields of `node` that adjusting its path changes, as they are now. */
function pathFields(
  node: SceneNode
): VectorPathChanges & Pick<SceneNode, 'cornerRadius' | 'variableWidthPoints'> {
  return structuredClone(
    pick(node, [
      'x',
      'y',
      'width',
      'height',
      'vectorNetwork',
      'variableWidthPoints',
      'fillGeometry',
      'strokeGeometry',
      'fills',
      'strokes',
      'cornerRadius'
    ])
  )
}

export function createPathAdjustActions(ctx: EditorContext, leavePathEdit: () => void) {
  let sessions = 0

  function canAdjust(node: SceneNode, kind: PathAdjustmentKind): boolean {
    if (kind === 'simplify' ? node.type !== 'VECTOR' : !SHAPES.has(node.type)) return false
    if (node.type === 'VECTOR' && !node.vectorNetwork?.segments.length) return false
    if (node.locked || !node.parentId) return false
    const target = overrideTarget(ctx.graph, node)
    return !(target && target.path.length > 0)
  }

  /** Whether any of these layers has a path that the command adjusts; it skips the others. */
  function canAdjustPaths(nodes: readonly SceneNode[], kind: PathAdjustmentKind): boolean {
    return nodes.some((node) => canAdjust(node, kind))
  }

  function place(subject: Subject, { network, points }: WidenedPath): void {
    const { original, origin } = subject
    const now = ctx.graph.getNode(subject.id)
    if (!now) return
    // The paints follow from the layer as it was; its place from where it is now, as fitting its
    // group or its auto layout may have moved it since.
    const { fills, strokes } = vectorChangesFromLocalPath(original, network)
    const moved = transformVectorNetwork(Matrix.translated(-origin.x, -origin.y), network)
    const changes = { ...vectorChangesFromLocalPath(now, moved), fills, strokes }
    if (now.type === 'VECTOR') {
      ctx.graph.updateNode(now.id, { ...changes, variableWidthPoints: points, cornerRadius: 0 })
    } else {
      subject.id = createVectorLike(ctx, original, changes, points)
      ctx.graph.deleteNode(original.id)
    }
    const { x, y } = computeAccurateBounds(network)
    subject.origin = { x, y }
  }

  /** Gives a layer back the path it had, a shape that became a vector its outline. */
  function putBack(subject: Subject): void {
    const { original, source, origin } = subject
    if (subject.id !== original.id) {
      const own = widthNetwork(original)
      const points = own ? rewrittenWidthPoints(own, source, original.variableWidthPoints) : []
      place(subject, { network: source, points })
      return
    }
    // A layer not changed yet is left alone, wherever its group or auto layout has it now.
    if (origin.x === 0 && origin.y === 0) return
    ctx.graph.updateNode(original.id, pathFields(original))
    subject.origin = { x: 0, y: 0 }
  }

  /**
   * Starts Offset path or Simplify path on the paths among these layers, changing nothing until
   * its first update. Null when none of them has a path to adjust.
   */
  function startPathAdjustment(
    nodes: readonly SceneNode[],
    kind: PathAdjustmentKind
  ): PathAdjustment | null {
    const renderer = ctx.getRenderer()
    if (!renderer) return null
    // A path open for editing is committed first: the layer then holds what is adjusted.
    leavePathEdit()
    const graph = ctx.graph
    const subjects = nodes.flatMap(({ id }): Subject[] => {
      const node = graph.getNode(id)
      if (!node || !canAdjust(node, kind)) return []
      const source = kind === 'offset' ? offsetSource(renderer, graph, node) : node.vectorNetwork
      if (!source) return []
      const original = structuredClone(node)
      return [{ original, source: cloneVectorNetwork(source), id, origin: { x: 0, y: 0 } }]
    })
    if (subjects.length === 0) return null

    const coalesceKey = `path-adjustment:${++sessions}`
    // The newest step: one from before the session, or the session's own once it changed a path.
    let newest = ctx.undo.peekUndo()
    let ended = false
    let changing = false
    const isActive = () => {
      // While it changes the paths itself, the history moves on without another edit.
      if (!changing) ended ||= ctx.graph !== graph || ctx.undo.peekUndo() !== newest
      return !ended
    }
    /** Takes back what the session changed, if it did, so the layers are exactly as they were. */
    const revert = () => {
      if (newest?.coalesceKey !== coalesceKey) return
      ctx.undo.undo()
      for (const subject of subjects) {
        subject.id = subject.original.id
        subject.origin = { x: 0, y: 0 }
      }
    }
    const change = (run: () => void) => {
      changing = true
      try {
        run()
      } finally {
        newest = ctx.undo.peekUndo()
        changing = false
      }
      ctx.requestRender()
    }

    return {
      kind,
      isActive,
      update(to) {
        if (!isActive()) return false
        if (to.amount === 0) {
          change(revert)
          return true
        }
        const adjusted = subjects.map(({ source }) => adjust(renderer, kind, source, to))
        // Where nothing is left of any path, they all stay as they were, with no step.
        if (adjusted.every((network) => network === null)) {
          change(revert)
          return false
        }
        const parentIds = new Set(subjects.flatMap(({ original }) => original.parentId ?? []))
        change(() =>
          recordEdit(ctx, { label: LABELS[kind], selection: 'restore', coalesceKey }, () => {
            for (const [index, subject] of subjects.entries()) {
              const network = adjusted[index]
              if (network) place(subject, adjustedWidths(kind, subject, network))
              else putBack(subject)
            }
            ctx.setSelectedIds(new Set(subjects.map(({ id }) => id)))
            ctx.runLayoutForParents(parentIds)
            fitEnclosingGroupsWithUndo(ctx, parentIds)
          })
        )
        return adjusted.every((network) => network !== null)
      },
      cancel() {
        if (!isActive()) return
        change(revert)
        ended = true
      }
    }
  }

  return { canAdjustPaths, startPathAdjustment }
}

/** An adjusted path, with the widths its layer's stroke has along it. */
function adjustedWidths(
  kind: PathAdjustmentKind,
  { original, source }: Subject,
  network: VectorNetwork
): WidenedPath {
  const points: readonly VariableWidthPoint[] = original.variableWidthPoints
  if (points.length === 0) return { network, points: [] }
  if (kind === 'offset') return redrawnWithWidths(widthNetwork(original), network, points)
  // A simplified path keeps its widths as far along as they were.
  const refitted = refittedWidthPoints(source, network, points)
  return {
    network,
    points: refitted.length > 0 ? refitted : sampledWidthPoints(source, network, points)
  }
}

function adjust(
  renderer: SkiaRenderer,
  kind: PathAdjustmentKind,
  source: VectorNetwork,
  { amount, join = 'MITER' }: PathAdjustmentAmount
): VectorNetwork | null {
  if (kind === 'offset') return offsetNetwork(renderer, source, amount, join)
  const { width, height } = computeAccurateBounds(source)
  // Squared, so that the low amounts, where most paths look right, are finely divided.
  const part = Math.min(Math.max(amount / 100, 0), 1) ** 2
  return simplifyNetwork(source, part * FULL_SIMPLIFICATION * Math.hypot(width, height))
}
