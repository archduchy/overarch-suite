import {
  OWN_EDIT,
  mergeCauses,
  type SceneGraph,
  type SceneNode,
  type WriteCause
} from '@open-pencil/scene-graph'

import { computeAllLayouts } from '#core/layout'

const isComponent = (node: SceneNode) => node.type === 'COMPONENT'

/** The components that hold instances of each of `seeds`, of their holders, and so on. */
function holdersOf(graph: SceneGraph, seeds: Set<string>): Map<string, Set<string>> {
  const holders = new Map<string, Set<string>>()
  const discover = (id: string): void => {
    if (holders.has(id)) return
    const parents = new Set<string>()
    holders.set(id, parents)
    for (const instance of graph.getInstances(id)) {
      const parent = instance.parentId ? graph.closest(instance.parentId, isComponent) : undefined
      if (parent) parents.add(parent.id)
    }
    for (const parent of parents) discover(parent)
  }
  for (const id of seeds) discover(id)
  return holders
}

/** The keys of `holders`, each before its own holders; `onLoop` hears of one that holds itself. */
function innerFirst(holders: Map<string, Set<string>>, onLoop: () => void): string[] {
  const result: string[] = []
  const active = new Set<string>()
  const visited = new Set<string>()
  const visit = (id: string): void => {
    if (active.has(id)) onLoop()
    if (active.has(id) || visited.has(id)) return
    active.add(id)
    for (const parent of holders.get(id) ?? []) visit(parent)
    active.delete(id)
    visited.add(id)
    result.push(id)
  }
  for (const id of holders.keys()) visit(id)
  return result.reverse()
}

function holdsItself(holders: Map<string, Set<string>>, id: string): boolean {
  const seen = new Set<string>()
  const next = [...(holders.get(id) ?? [])]
  for (let holder = next.pop(); holder !== undefined; holder = next.pop()) {
    if (holder === id) return true
    if (seen.has(holder)) continue
    seen.add(holder)
    for (const outer of holders.get(holder) ?? []) next.push(outer)
  }
  return false
}

/**
 * The components to sync after `seeds` changed, each before the components that hold its
 * instances, so a copy of an instance syncs from a component already synced.
 */
export function componentSyncOrder(graph: SceneGraph, seeds: Set<string>): string[] {
  return innerFirst(holdersOf(graph, seeds), () => {
    throw new Error('Cyclic component synchronization dependency')
  })
}

/**
 * As `componentSyncOrder`, without the components that hold themselves: two people on a shared
 * board can each make a fair move that together close such a loop. Syncing one would copy it into
 * itself, a level deeper each time, so its instances stay as they are until the loop is undone.
 */
function openSyncOrder(graph: SceneGraph, seeds: Set<string>): string[] {
  const holders = holdersOf(graph, seeds)
  let hasLoop = false
  const order = innerFirst(holders, () => {
    hasLoop = true
  })
  return hasLoop ? order.filter((id) => !holdsItself(holders, id)) : order
}

/**
 * Brings the instances of every component holding one of `ids` in line with it, inner components
 * first, and returns those components. A removed layer is found through the parent it left.
 */
export function syncComponentsHolding(graph: SceneGraph, ids: Iterable<string>): Set<string> {
  const componentIds = new Set<string>()
  for (const id of ids) {
    const component = graph.closest(id, isComponent)
    if (component) componentIds.add(component.id)
  }
  graph.syncInstancesTogether(openSyncOrder(graph, componentIds))
  return componentIds
}

/** Components to sync for the same reason. */
interface PendingSync {
  readonly ids: Set<string>
  cause: WriteCause
  /** Whether they changed only by values that every app works out, by the hand of who is here. */
  isWorkedOut: boolean
}

type ComputeLayouts = (graph: SceneGraph, scopeId?: string) => void

/**
 * Only the pages that actually changed need layout work: the edited subtrees, the components
 * they belong to, and every instance of those components, which may sit on another page.
 */
function affectedPageIds(
  graph: SceneGraph,
  editedIds: Iterable<string>,
  componentIds: Iterable<string>
): Set<string> {
  const pageIds = new Set<string>()
  const addPageOf = (nodeId: string) => {
    // Layout recomputation is scoped to pages.
    const pageId = graph.pageOf(nodeId)
    if (pageId) pageIds.add(pageId)
  }

  for (const id of editedIds) addPageOf(id)
  for (const componentId of componentIds) {
    addPageOf(componentId)
    for (const instance of graph.getInstances(componentId)) addPageOf(instance.id)
  }
  return pageIds
}

export function createComponentSyncScheduler(
  getGraph: () => SceneGraph,
  requestRender: () => void,
  computeLayouts: ComputeLayouts = computeAllLayouts
) {
  /** What the person here changed, and what others did, whose own apps sync what they change. */
  const pending = new Map<'own' | 'others', PendingSync>()
  let isFlushingComponentSync = false
  let syncPaused = false

  function flushComponentSync() {
    const graph = getGraph()
    const parts = [pending.get('own'), pending.get('others')]
    pending.clear()
    for (const part of parts) {
      if (!part) continue
      const sync = () => syncHolding(part.ids)
      graph.causedBy(part.cause, () => (part.isWorkedOut ? graph.workOutDuring(sync) : sync()))
    }
  }

  function syncHolding(ids: Set<string>) {
    isFlushingComponentSync = true
    try {
      const graph = getGraph()
      const componentIds = syncComponentsHolding(graph, ids)
      if (componentIds.size > 0) {
        const pageIds = affectedPageIds(graph, ids, componentIds)
        if (pageIds.size === 0) computeLayouts(graph)
        else for (const pageId of pageIds) computeLayouts(graph, pageId)
        requestRender()
      }
    } finally {
      isFlushingComponentSync = false
    }
  }

  function scheduleComponentSync(nodeId: string) {
    // Import/materialization has already resolved component overrides. These updates
    // are not authored component edits and must not reset instances to their defaults.
    // Layout's own writes are results, not edits: it lays out the instances too, and the edit
    // that made it run has already scheduled its sync. A collaborator's change arrives with its
    // instances already synced; syncing them again here would copy new layers in twice (#2451).
    const graph = getGraph()
    if (syncPaused || isFlushingComponentSync) return
    if (graph.isApplyingImportedState || graph.isApplyingLayout || graph.isApplyingPeerChanges) {
      return
    }
    const { cause, isWorkingOut } = graph
    // What someone else's change has every app work out reaches an instance's layers by their own
    // bindings. Syncing here would also show whatever else the instance has not been given yet.
    if (cause !== OWN_EDIT && isWorkingOut) return
    if (pending.size === 0) queueMicrotask(flushComponentSync)
    const key = cause === OWN_EDIT ? 'own' : 'others'
    const part = pending.get(key) ?? { ids: new Set(), cause, isWorkedOut: true }
    pending.set(key, part)
    part.ids.add(nodeId)
    part.cause = mergeCauses(part.cause, cause)
    part.isWorkedOut &&= isWorkingOut
  }

  /** Syncs the components that hold these layers, or that these instances show, for everyone. */
  function syncPeerComponents(layerIds: Iterable<string>) {
    const graph = getGraph()
    const ids = new Set<string>()
    for (const id of layerIds) {
      ids.add(id)
      const node = graph.getNode(id)
      if (node?.type === 'INSTANCE' && node.componentId) ids.add(node.componentId)
    }
    graph.drawForAllDuring(() => syncHolding(ids))
  }

  return {
    scheduleComponentSync,
    /** What the editor offers of it. */
    instanceSync: {
      syncPeerComponents,
      /** Brings instances in line with the component edits scheduled so far, now. */
      flushComponentSync,
      /** Instances are being brought in line with their components: results, not edits. */
      isSyncingComponents: () => isFlushingComponentSync
    },
    /**
     * Runs `fn` without scheduling component syncs for its writes, for an edit that already
     * gives every instance layer what syncing would, such as converting each stored color.
     */
    withoutComponentSync: <T>(fn: () => T): T => {
      const previous = syncPaused
      syncPaused = true
      try {
        return fn()
      } finally {
        syncPaused = previous
      }
    }
  }
}
