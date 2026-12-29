import type * as Y from 'yjs'

import { isInstanceLayerId } from '@open-pencil/scene-graph/instances'

import { byPlacement } from '../gate/edited'
import { heldLayers, heldParents, type HeldLayers } from '../gate/held'

const PAGE = 'CANVAS'
const COMPONENTS: ReadonlySet<unknown> = new Set(['COMPONENT', 'COMPONENT_SET'])

/** The layers a document holds, with what is in each, as they are shown. */
function readTree(held: HeldLayers, ids: readonly string[]) {
  const children = new Map<string, string[]>()
  const parents = new Map<string, string>()
  for (const id of ids) {
    const parent = Array.from(heldParents(held.get(id)))
      .filter(([other]) => other !== id && held.get(other))
      .sort(byPlacement)
      .at(0)?.[0]
    if (parent === undefined) continue
    parents.set(id, parent)
    const others = children.get(parent)
    if (others) others.push(id)
    else children.set(parent, [id])
  }
  return { children, parents }
}

/** What instances hold of their components, which goes with them, whoever's app made it. */
function findCopies(
  instances: readonly string[],
  children: ReadonlyMap<string, readonly string[]>
): ReadonlySet<string> {
  const copies = new Set<string>()
  const open = Array.from(instances)
  for (let id = open.pop(); id !== undefined; id = open.pop()) {
    for (const child of children.get(id) ?? []) {
      if (copies.has(child) || !isInstanceLayerId(child)) continue
      copies.add(child)
      open.push(child)
    }
  }
  return copies
}

/**
 * The layers someone added that can be removed without taking anything of others with them, each
 * without the ones inside it. What holds a layer someone else made stays, as does a component that
 * an instance of someone else shows, a style, and the last page.
 */
export function findAddedLayers(ydoc: Y.Doc, isTheirs: (client: number) => boolean): string[] {
  const held = heldLayers(ydoc)
  const ids = Array.from(ydoc.getMap('nodes').keys())
  const field = (id: string, name: string) => held.get(id)?.get(name)
  const { children, parents } = readTree(held, ids)
  const copies = findCopies(
    ids.filter((id) => field(id, 'type') === 'INSTANCE'),
    children
  )

  const added = new Set<string>()
  for (const id of ids) {
    const maker = held.madeBy(id)
    if (maker === undefined || !isTheirs(maker) || copies.has(id)) continue
    const isStyle =
      field(id, 'internalOnly') === true && field(id, 'type') !== PAGE && !children.has(id)
    if (!isStyle) added.add(id)
  }

  /** Leaves out a layer and all it is in, so that what is left holds nothing that stays. */
  const keep = (start: string) => {
    added.delete(start)
    for (let id = parents.get(start); id !== undefined; id = parents.get(id))
      if (!added.delete(id) && !copies.has(id)) return
  }
  for (const id of ids) if (!added.has(id) && !copies.has(id)) keep(id)

  /** Whether a layer, or the instance it is a copy in, is one of those to remove. */
  const goes = (start: string) => {
    let id: string | undefined = start
    while (id !== undefined && copies.has(id)) id = parents.get(id)
    return id !== undefined && added.has(id)
  }
  // Keeping one component can keep an instance in it, and with that another component.
  for (let isDone = false; !isDone;) {
    isDone = true
    for (const id of Array.from(added)) {
      if (!COMPONENTS.has(field(id, 'type'))) continue
      if (Array.from(held.instancesOf(id)).every(goes)) continue
      keep(id)
      isDone = false
    }
  }

  const pages = Array.from(held.pages)
  if (pages.length > 0 && pages.every((id) => added.has(id))) added.delete(pages[0])
  return Array.from(added).filter((id) => {
    const parent = parents.get(id)
    return parent === undefined || !goes(parent)
  })
}
