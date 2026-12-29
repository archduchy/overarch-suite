import type { SceneGraph, SceneNode } from '@open-pencil/scene-graph'
import { isInstanceLayerId } from '@open-pencil/scene-graph/instances'

/** The layer an instance shows, through the instances nested copies are linked to. */
export function shownLayer(graph: SceneGraph, instance: SceneNode): SceneNode | undefined {
  const seen = new Set<SceneNode>()
  let node = instance.componentId ? graph.getNode(instance.componentId) : undefined
  while (node?.type === 'INSTANCE' && node.componentId && !seen.has(node)) {
    seen.add(node)
    node = graph.getNode(node.componentId)
  }
  return node
}

/** The components a layer sits in. */
function holdingComponents(graph: SceneGraph, node: SceneNode): string[] {
  const holders: string[] = []
  graph.closest(node.id, (ancestor) => {
    if (ancestor.type === 'COMPONENT') holders.push(ancestor.id)
    return false
  })
  return holders
}

/** What one instance has the components around it show. */
interface Use {
  readonly holders: readonly string[]
  readonly shown: string
}

/** How many instances in each component show each other one. */
type UseCounts = Map<string, Map<string, number>>

/**
 * The components from which one can go on forever from what a component shows to what that shows,
 * the ones that show themselves in the end among them: none in a sound document.
 */
function endlessComponents(uses: UseCounts): ReadonlySet<string> {
  const users = new Map<string, string[]>()
  const left = new Map<string, number>()
  for (const [holder, shown] of uses) {
    left.set(holder, shown.size)
    for (const id of shown.keys()) {
      const known = users.get(id)
      if (known) known.push(holder)
      else users.set(id, [holder])
    }
  }
  const ending = [...users.keys()].filter((id) => !left.has(id))
  // What is added while the loop runs is reached by it too.
  for (const id of ending)
    for (const holder of users.get(id) ?? []) {
      const others = (left.get(holder) ?? 0) - 1
      left.set(holder, others)
      if (others > 0) continue
      left.delete(holder)
      ending.push(holder)
    }
  return new Set(left.keys())
}

/** Which components each component's layers show, which `recount` keeps true through changes. */
export class ComponentUses {
  private readonly counted = new Map<SceneNode, Use>()
  private readonly counts: UseCounts = new Map()
  /** The components that can show themselves; null once a change may have added to them. */
  private endless: ReadonlySet<string> | null

  constructor(private readonly graph: SceneGraph) {
    this.endless = null
    for (const node of graph.nodes.values()) this.count(node)
    this.endless = endlessComponents(this.counts)
  }

  /** Whether `instance` sits in a component that the one it shows shows in turn, or in that one. */
  containsItself(instance: SceneNode, componentId: string): boolean {
    const { endless } = this
    if (endless && !endless.has(componentId)) return false
    const holders = new Set(holdingComponents(this.graph, instance))
    if (holders.size === 0) return false
    const reached = new Set([componentId])
    for (const id of reached) {
      if (holders.has(id)) return true
      for (const used of this.counts.get(id)?.keys() ?? [])
        if (!endless || endless.has(used)) reached.add(used)
    }
    return false
  }

  /** Counts the instances among `nodes`, whose type, id or component changed, as they are now. */
  recount(nodes: readonly SceneNode[]): void {
    for (const node of nodes) {
      const use = this.counted.get(node)
      if (use) this.add(use, -1)
      this.counted.delete(node)
      this.count(node)
    }
  }

  private count(node: SceneNode): void {
    // A copy shows what its component's own layer does, which counts for that component.
    if (node.type !== 'INSTANCE' || isInstanceLayerId(node.id)) return
    const shown = shownLayer(this.graph, node)?.id
    const holders = shown ? holdingComponents(this.graph, node) : []
    if (!shown || holders.length === 0) return
    const use = { holders, shown }
    this.counted.set(node, use)
    this.add(use, 1)
  }

  private add({ holders, shown }: Use, change: number): void {
    for (const holder of holders) {
      const used = this.counts.get(holder) ?? new Map<string, number>()
      this.counts.set(holder, used)
      const count = (used.get(shown) ?? 0) + change
      if (count === 1 && change > 0) this.endless = null
      if (count > 0) used.set(shown, count)
      else used.delete(shown)
    }
  }
}
