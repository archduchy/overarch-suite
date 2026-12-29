import { encodeNodeForYjs } from '#collab/node/codec'
import type { LocalEdit } from '#collab/shared-tree/sync'
import { uniq } from 'es-toolkit'
import type * as Y from 'yjs'

import type { SceneGraph, SceneNode } from '@open-pencil/scene-graph'
import { isInstanceLayerId } from '@open-pencil/scene-graph/instances'
import { layerMediaHashes } from '@open-pencil/scene-graph/transfer'
import { appendAll } from '@open-pencil/std/arrays'

import { SIZE_LIMITS } from '../size/budget'
import { addContainer, addHistory, addValue, noCost } from '../size/cost'

/** The bytes a guest can still add to a board. */
export interface GuestRoomLeft {
  /**
   * What the host last said, less what was added since, and below zero once more was added than
   * that; null while it has not said.
   */
  left(): number | null
  spend(bytes: number): void
}

/** How far small additions go past the end; the host keeps twice that, also for changes. */
const SMALL_PAST = SIZE_LIMITS.guestReserve / 2
const PICTURE = { depth: 1, isLayer: false, isFirst: true } as const
const LAYER = { ...PICTURE, isLayer: true } as const
const FIELD = { ...PICTURE, depth: 2 } as const
const OVERRIDE = { ...PICTURE, depth: 3 } as const

/** What a new layer takes on the host, its pictures aside, about as `size/tally.ts` counts it. */
function layerBytes(node: SceneNode): number {
  const cost = noCost()
  addContainer(cost, true)
  addHistory(cost, { ...LAYER, key: node.id }, 1)
  // The outlines of letters are held once for all texts, so this one brings few or none.
  const glyphs = node.derivedTextGlyphs?.map((glyph) => ({ ...glyph, commandsBlob: '' }))
  for (const [key, value] of Object.entries(encodeNodeForYjs(node))) {
    if (value === undefined) continue
    addHistory(cost, { ...FIELD, key }, 1)
    addValue(cost, key === 'derivedTextGlyphs' ? glyphs : value)
  }
  const { self, layers } = node.instanceOverrides
  for (const fields of [self, ...layers.values()]) {
    for (const [key, value] of fields) {
      addHistory(cost, { ...OVERRIDE, key }, 1)
      addValue(cost, value)
    }
  }
  return cost.bytes
}

/** A layer and all that is in it. */
function layersIn(graph: SceneGraph, id: string): SceneNode[] {
  const found: SceneNode[] = []
  const open = [id]
  for (let next = open.pop(); next !== undefined; next = open.pop()) {
    const node = graph.getNode(next)
    if (!node) continue
    found.push(node)
    appendAll(open, node.childIds)
  }
  return found
}

/** Takes out new instances of components that are gone, as they do not stay without those. */
function takeOutInstances(
  added: readonly { readonly id: string; readonly nodes: readonly SceneNode[] }[],
  gone: ReadonlySet<string>,
  takeOut: (nodes: readonly SceneNode[]) => void
): void {
  const showsGone = ({ componentId }: SceneNode) => componentId !== null && gone.has(componentId)
  for (let count = -1; count !== gone.size;) {
    count = gone.size
    for (const { id, nodes } of added) if (!gone.has(id) && nodes.some(showsGone)) takeOut(nodes)
  }
}

/** What of an edit a board has no room for. */
export interface TooLarge {
  /** Whether new layers were taken out. */
  readonly layers: boolean
  /** The names of pictures its other layers have to do without. */
  readonly pictures: ReadonlySet<string>
}

/**
 * Takes the new layers out of an edit that the board has no room for, each with all that is in it.
 * Small ones go on for a while, as the host keeps some room for those.
 */
export function takeOutTooLarge(
  edit: LocalEdit,
  { graph, ydoc }: { graph: SceneGraph; ydoc: Y.Doc },
  room?: GuestRoomLeft
): TooLarge {
  const pictures = new Set<string>()
  let left = room?.left() ?? null
  if (!room || left === null) return { layers: false, pictures }
  const held = ydoc.getMap('nodes')
  const images = ydoc.getMap('images')
  const isNew = (id: string) => !held.has(id)

  /** The pictures these layers bring that the board does not have yet, with what each takes. */
  const brought = new Set<string>()
  function picturesOf(nodes: readonly SceneNode[]): Map<string, number> {
    const sizes = new Map<string, number>()
    for (const name of nodes.flatMap(layerMediaHashes)) {
      const bytes = images.has(name) || brought.has(name) ? undefined : graph.images.get(name)
      if (!bytes) continue
      const cost = noCost()
      addHistory(cost, { ...PICTURE, key: name }, 1)
      addValue(cost, bytes)
      sizes.set(name, cost.bytes)
    }
    return sizes
  }

  const layers = uniq([...edit.changed, ...edit.placed]).flatMap((id) => graph.getNode(id) ?? [])
  const added = layers
    .filter(({ id, parentId }) => isNew(id) && (parentId === null || !isNew(parentId)))
    .map(({ id }) => {
      const nodes = layersIn(graph, id)
      const bytes = nodes.reduce((sum, node) => sum + (isNew(node.id) ? layerBytes(node) : 0), 0)
      return { id, nodes, bytes }
    })
  const changed = layers.filter(({ id }) => !isNew(id))
  const whole = [
    ...added.map(({ bytes }) => bytes),
    ...picturesOf([...changed, ...added.flatMap(({ nodes }) => nodes)]).values()
  ].reduce((sum, bytes) => sum + bytes, 0)
  if (whole <= left || (whole <= SIZE_LIMITS.small && left > -SMALL_PAST)) {
    room.spend(whole)
    return { layers: false, pictures }
  }

  const before = left
  for (const [name, bytes] of picturesOf(changed)) {
    if (bytes > left) pictures.add(name)
    else {
      brought.add(name)
      left -= bytes
    }
  }
  const gone = new Set<string>()
  const takeOut = (nodes: readonly SceneNode[]) => {
    for (const { id } of nodes) gone.add(id)
    graph.deleteNode(nodes[0].id)
  }
  const staying: (typeof added)[number][] = []
  for (const part of added) {
    const sizes = picturesOf(part.nodes)
    const bytes = Array.from(sizes.values()).reduce((sum, size) => sum + size, part.bytes)
    // A new group around layers from before stays, as they would go with it, and so do layers of
    // an instance, which its component has already.
    if (bytes > left && !isInstanceLayerId(part.id) && part.nodes.every(({ id }) => isNew(id)))
      takeOut(part.nodes)
    else {
      left -= bytes
      for (const name of sizes.keys()) brought.add(name)
      staying.push(part)
    }
  }
  takeOutInstances(
    staying.filter(({ nodes }) => nodes.every(({ id }) => isNew(id))),
    gone,
    takeOut
  )
  for (const ids of [edit.changed, edit.placed, edit.reordered, edit.previousParents])
    for (const id of gone) ids.delete(id)
  room.spend(before - left)
  return { layers: gone.size > 0, pictures }
}
