import type { SceneNode, VariableValue } from '../types'
import { mapMotionVariables, motionVariableIds } from '../variables/timing'
import { mapVariableValueReferences } from '../variables/value'
import { actionVariableIds, everyAction, mapActions } from './actions'
import type { PrototypeAction, PrototypeInteraction, PrototypeLink } from './types'

type NodeMap = ReadonlyMap<string, SceneNode>

/** Every action of a layer's interactions, those inside conditionals included. */
function allActions(interactions: readonly PrototypeInteraction[]): PrototypeAction[] {
  return interactions.flatMap(({ actions }) => [...everyAction(actions)])
}

/**
 * The links of a layer's interactions, whether or not what they go to exists, with those a
 * conditional may follow.
 */
export function prototypeLinks(interactions: readonly PrototypeInteraction[]): PrototypeLink[] {
  return allActions(interactions).filter((action) => action.type === 'NODE')
}

/** The layers a layer's interactions go to. */
export function linkTargets(node: Pick<SceneNode, 'interactions'>): string[] {
  return prototypeLinks(node.interactions).flatMap(({ targetId }) => targetId ?? [])
}

/**
 * The interactions going to other layers, or the same list when `map` renames none of them; one
 * it gives null goes nowhere until it is given a target.
 */
export function mapLinkTargets(
  interactions: PrototypeInteraction[],
  map: (layerId: string) => string | null
): PrototypeInteraction[] {
  return mapActions(interactions, (action) => {
    if (action.type !== 'NODE' || action.targetId === null) return action
    const targetId = map(action.targetId)
    return targetId === action.targetId ? action : { ...action, targetId }
  })
}

/** The variables a layer's interactions name: those transitions follow, and actions set or read. */
export function prototypeVariableIds(node: Pick<SceneNode, 'interactions'>): string[] {
  return allActions(node.interactions).flatMap((action) =>
    action.type === 'NODE' ? motionVariableIds(action.transition) : actionVariableIds(action)
  )
}

/** The collections a layer's interactions set a mode of. */
export function prototypeCollectionIds(node: Pick<SceneNode, 'interactions'>): string[] {
  return allActions(node.interactions).flatMap((action) =>
    action.type === 'SET_VARIABLE_MODE' ? (action.collectionId ?? []) : []
  )
}

/** Names variables, collections, and modes anew; one a map gives nothing for has no new name. */
export interface PrototypeVariableNames {
  variable: (variableId: string) => string | undefined
  collection?: (collectionId: string) => string | undefined
  mode?: (modeId: string) => string | undefined
}

/**
 * The interactions with the variables they name renamed. A transition lets go of one that has no
 * new name, as it has values of its own; an action keeps naming it, and does nothing until the
 * document has it, as a link to a layer left behind does.
 */
export function mapPrototypeVariables(
  interactions: PrototypeInteraction[],
  { variable, collection, mode }: PrototypeVariableNames
): PrototypeInteraction[] {
  const named = (id: string) => variable(id) ?? id
  const modeNamed = (id: string) => mode?.(id) ?? id
  const renamed = (value: VariableValue | null) =>
    value === null ? null : mapVariableValueReferences(value, named, modeNamed)
  return mapActions(interactions, (action) => {
    switch (action.type) {
      case 'NODE':
        return motionVariableIds(action.transition).length > 0
          ? { ...action, transition: mapMotionVariables(action.transition, variable) }
          : action
      case 'SET_VARIABLE':
        return {
          ...action,
          variableId: action.variableId === null ? null : named(action.variableId),
          value: renamed(action.value)
        }
      case 'SET_VARIABLE_MODE': {
        const { collectionId, modeId } = action
        return {
          ...action,
          collectionId: collectionId === null ? null : (collection?.(collectionId) ?? collectionId),
          modeId: modeId === null ? null : modeNamed(modeId)
        }
      }
      case 'CONDITIONAL':
        return {
          ...action,
          blocks: action.blocks.map((block) => ({ ...block, condition: renamed(block.condition) }))
        }
      default:
        return action
    }
  })
}

/**
 * The layers whose interactions go to other layers, so renaming layers and drawing a page's links
 * need not read every layer. Built when first asked. A layer stays listed once it linked one, so
 * undo and recovery bringing its links back need not list it again.
 */
export class PrototypeLinkIndex {
  private readonly ids = new Set<string>()
  private indexed: NodeMap | null = null

  constructor(private readonly nodes: () => NodeMap) {}

  /** Lists a node just created, or whose interactions just changed, when it links a layer. */
  changed(node: SceneNode): void {
    if (this.indexed && linkTargets(node).length > 0) this.ids.add(node.id)
  }

  /** The layers whose interactions go to a layer, whether or not it exists. */
  linked(): SceneNode[] {
    const nodes = this.current()
    return [...this.ids].flatMap((id) => {
      const node = nodes.get(id)
      return node && linkTargets(node).length > 0 ? [node] : []
    })
  }

  /** The layers going to one `renames` renames, and their interactions once it is renamed. */
  renamed(
    renames: ReadonlyMap<string, string>
  ): Array<{ node: SceneNode; changes: Partial<SceneNode> }> {
    return this.linked().flatMap((node) => {
      const interactions = mapLinkTargets(node.interactions, (id) => renames.get(id) ?? id)
      return interactions === node.interactions ? [] : [{ node, changes: { interactions } }]
    })
  }

  private current(): NodeMap {
    const nodes = this.nodes()
    if (this.indexed !== nodes) {
      this.ids.clear()
      for (const node of nodes.values()) if (linkTargets(node).length > 0) this.ids.add(node.id)
      this.indexed = nodes
    }
    return nodes
  }
}
