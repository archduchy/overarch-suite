import { paintOrder } from './layout/stacking'
import { isClippedToBelow } from './pictures/clip'
import type { SceneNode } from './types'

/**
 * The layer as it masks: an outline mask masks with its shape alone, so Figma ignores how opaque
 * its fills are, and the canvas and hit testing take them as opaque.
 */
export function asMaskShape(node: SceneNode): SceneNode {
  if (node.maskType !== 'VECTOR') return node
  return {
    ...node,
    fills: node.fills.map((fill) => ({ ...fill, opacity: 1, color: { ...fill.color, a: 1 } }))
  }
}

/** Whether a layer masks its siblings: a mask that is shown, since a hidden mask masks nothing. */
export function isVisibleMask(node: Pick<SceneNode, 'visible' | 'isMask'>): boolean {
  return node.visible && node.isMask
}

/**
 * A run of masks and the siblings they mask, as indices into the children: the masks are
 * `[start, maskedStart)` and what they mask `[maskedStart, end)`, which may be empty.
 */
export interface MaskRun {
  readonly start: number
  readonly maskedStart: number
  readonly end: number
}

/**
 * Where masks act among a container's children, bottom to top. A visible mask, with the visible
 * masks right after it, masks every sibling after them up to the next visible mask, which starts
 * a run of its own; a sibling that is hidden or a hidden mask is masked like any other (Figma
 * desktop, live). Children before the first mask are not in any run.
 */
export function maskRuns<T>(children: readonly T[], isMask: (child: T) => boolean): MaskRun[] {
  const runs: MaskRun[] = []
  let index = 0
  while (index < children.length) {
    if (!isMask(children[index])) {
      index++
      continue
    }
    const start = index
    while (index < children.length && isMask(children[index])) index++
    const maskedStart = index
    while (index < children.length && !isMask(children[index])) index++
    runs.push({ start, maskedStart, end: index })
  }
  return runs
}

/**
 * A layer with the layers clipped to it, as indices into the children: `base` is the layer whose
 * shape they keep, and `[base + 1, end)` are the clipped ones, at least one.
 */
export interface ClipRun {
  readonly base: number
  readonly end: number
}

/**
 * Which children are clipped to which, bottom to top. Clipped layers in a row all belong to the
 * nearest layer below that isn't clipped itself. One with nothing below it draws as any other
 * layer, and those above are clipped to it. A mask is no base and isn't clipped, so no run reaches
 * across one. A hidden base still has its run: with it hidden, none of the run draws.
 */
export function clipRuns<T>(
  children: readonly T[],
  isClipped: (child: T) => boolean,
  isMask: (child: T) => boolean = () => false
): ClipRun[] {
  const runs: ClipRun[] = []
  let base = -1
  for (let index = 0; index < children.length; index++) {
    const child = children[index]
    if (isMask(child)) {
      base = -1
      continue
    }
    if (base === -1 || !isClipped(child)) {
      base = index
      continue
    }
    if (runs.at(-1)?.base === base) runs.pop()
    runs.push({ base, end: index + 1 })
  }
  return runs
}

/** A container's children with the clipped ones taken out of the row and put to their bases. */
export interface ClippedChildren {
  /** The children that aren't clipped to another, in their order. */
  readonly bases: readonly string[]
  /** What is clipped to each of them, bottom to top, by its id. */
  readonly over: ReadonlyMap<string, readonly string[]>
  /** Every child that is clipped to another. */
  readonly clipped: ReadonlySet<string>
}

/** `clipRuns` for a container's children in the order they are drawn; null when none is clipped. */
export function clippedChildren(
  graph: { getNode: (id: string) => SceneNode | undefined },
  order: readonly string[]
): ClippedChildren | null {
  const isClipped = (id: string) => {
    const child = graph.getNode(id)
    return child !== undefined && isClippedToBelow(child)
  }
  if (!order.some(isClipped)) return null
  // A slice draws nothing, so what is above it is clipped to what is below it.
  const row = order.filter((id) => graph.getNode(id)?.type !== 'SLICE')
  const runs = clipRuns(row, isClipped, (id) => {
    const child = graph.getNode(id)
    return child !== undefined && isVisibleMask(child)
  })
  if (runs.length === 0) return null
  const over = new Map(runs.map(({ base, end }) => [row[base], row.slice(base + 1, end)]))
  const clipped = new Set([...over.values()].flat())
  return { bases: order.filter((id) => !clipped.has(id)), over, clipped }
}

/**
 * `clippedChildren` for layers picked from anywhere, such as a selection: each is clipped to what
 * it is clipped to in the document. One whose base isn't among them isn't in here, as it is then
 * drawn whole.
 */
export function clippedAmong(
  graph: { getNode: (id: string) => SceneNode | undefined },
  ids: readonly string[]
): ClippedChildren | null {
  if (ids.length < 2) return null
  const parentIds = new Set<string>()
  for (const id of ids) {
    const node = graph.getNode(id)
    if (node?.parentId && isClippedToBelow(node)) parentIds.add(node.parentId)
  }
  if (parentIds.size === 0) return null
  const picked = new Set(ids)
  const over = new Map<string, readonly string[]>()
  for (const parentId of parentIds) {
    const parent = graph.getNode(parentId)
    const runs = parent && clippedChildren(graph, paintOrder(parent))?.over
    for (const [base, above] of runs ?? []) {
      const kept = above.filter((id) => picked.has(id))
      if (picked.has(base) && kept.length > 0) over.set(base, kept)
    }
  }
  if (over.size === 0) return null
  const clipped = new Set([...over.values()].flat())
  return { bases: ids.filter((id) => !clipped.has(id)), over, clipped }
}

/**
 * Where among a container's children a new layer goes that is wanted at `index`: above the clipped
 * layers there, which would else be clipped to the new one instead of to their own.
 */
export function indexAboveClipped(
  graph: { getNode: (id: string) => SceneNode | undefined },
  container: Pick<SceneNode, 'childIds' | 'itemReverseZIndex' | 'layoutMode'>,
  index: number
): number {
  const { childIds } = container
  const clipped = clippedChildren(graph, paintOrder(container))?.clipped
  let place = index
  while (clipped?.has(childIds[place])) place++
  return place
}

/** A container's children without the ones clipped to another, which add nothing to its shape. */
export function unclippedChildIds(
  graph: { getNode: (id: string) => SceneNode | undefined },
  container: Pick<SceneNode, 'childIds' | 'itemReverseZIndex' | 'layoutMode'>
): readonly string[] {
  const clips = clippedChildren(graph, paintOrder(container))
  return clips ? container.childIds.filter((id) => !clips.clipped.has(id)) : container.childIds
}

/** A layer an export writes, with the visible layers clipped to it, bottom first. */
export interface ClipGroup {
  base: SceneNode
  /** None when the layer has nothing clipped to it, or is hidden and so hides what is. */
  over: SceneNode[]
}

function groupsOf(
  graph: { getNode: (id: string) => SceneNode | undefined },
  ids: readonly string[],
  clips: ClippedChildren | null
): ClipGroup[] {
  return ids.flatMap((id) => {
    const base = graph.getNode(id)
    if (!base || clips?.clipped.has(id)) return []
    const over = base.visible
      ? (clips?.over.get(id) ?? []).flatMap((above) => {
          const node = graph.getNode(above)
          return node?.visible ? [node] : []
        })
      : []
    return [{ base, over }]
  })
}

/**
 * A container's children in `order`, for a format that can't clip one layer to another: it writes
 * a group with layers `over` its base as one picture.
 */
export function childClipGroups(
  graph: { getNode: (id: string) => SceneNode | undefined },
  container: SceneNode,
  order: readonly string[] = container.childIds
): ClipGroup[] {
  return groupsOf(graph, order, clippedChildren(graph, paintOrder(container)))
}

/** `childClipGroups` for the layers an export was asked for, wherever they lie. */
export function clipGroupsAmong(
  graph: { getNode: (id: string) => SceneNode | undefined },
  ids: readonly string[]
): ClipGroup[] {
  return groupsOf(graph, ids, clippedAmong(graph, ids))
}

/** The ids of a group's layers, bottom first. */
export function clipGroupIds({ base, over }: ClipGroup): string[] {
  return [base.id, ...over.map((node) => node.id)]
}
