import { generateId, type SceneNode } from '@open-pencil/scene-graph'
import { instanceOverrideFields, recordInstanceOverride } from '@open-pencil/scene-graph/instances'
import {
  actionAt,
  defaultInteraction,
  defaultPrototypeTransition,
  flowForLink,
  isScreen,
  mapActionList,
  nextFlowName,
  overlaySettings,
  screenOf,
  type ActionPath,
  type OverlaySettings,
  type PrototypeFlowStart,
  type PrototypeInteraction,
  type PrototypeLink,
  type ScrollBehavior,
  type ScrollDirection
} from '@open-pencil/scene-graph/prototype'

import { recordEdit } from '#core/editor/history/edit'
import type { EditorContext } from '#core/editor/types'

/** The layers that can scroll what they hold. */
const SCROLLING_TYPES: ReadonlySet<SceneNode['type']> = new Set(['FRAME', 'COMPONENT', 'INSTANCE'])

/** Whether a layer can scroll what it holds, as Figma's Scroll behaviour offers. */
export function canScroll(node: SceneNode): boolean {
  return SCROLLING_TYPES.has(node.type)
}

/** Whether a layer can have interactions: anything on a page but a section or the page itself. */
export function canInteract(node: SceneNode): boolean {
  return node.type !== 'CANVAS' && node.type !== 'SECTION'
}

/**
 * Prototyping as the Prototype tab edits it: what layers do when clicked, where flows start, and
 * how frames scroll and open as overlays. Each call is one undo step.
 */
export function createPrototypeActions(ctx: EditorContext) {
  function write(
    label: string,
    changes: ReadonlyMap<string, Partial<SceneNode>>,
    coalesceKey?: string
  ): void {
    if (changes.size === 0) return
    recordEdit(ctx, { label, selection: 'keep', coalesceKey }, () => {
      for (const [id, fields] of changes) {
        const node = ctx.graph.getNode(id)
        if (!node) continue
        const overridden = instanceOverrideFields(node, fields)
        ctx.graph.updateNode(id, structuredClone(fields))
        recordInstanceOverride(ctx.graph, id, overridden)
      }
    })
    ctx.requestRender()
  }

  /** Each layer's change, for the layers `change` gives one for. */
  function edit(
    label: string,
    ids: Iterable<string>,
    change: (node: SceneNode) => Partial<SceneNode> | null,
    coalesceKey?: string
  ): void {
    const changes = new Map<string, Partial<SceneNode>>()
    for (const id of ids) {
      const node = ctx.graph.getNode(id)
      const fields = node && change(node)
      if (fields) changes.set(id, fields)
    }
    write(label, changes, coalesceKey)
  }

  /** Gives layers an interaction of their own after the ones they have, by default a new link. */
  function addInteraction(
    ids: Iterable<string>,
    interaction: Omit<PrototypeInteraction, 'id'> = defaultInteraction('', null)
  ): void {
    edit('Add interaction', ids, (node) =>
      canInteract(node)
        ? { interactions: [...node.interactions, { ...interaction, id: generateId() }] }
        : null
    )
  }

  /**
   * Changes the interaction at `index` of each layer; layers without one there are left alone.
   * Calls that share a `coalesceKey`, such as the steps of one color picker drag, undo together.
   */
  function updateInteraction(
    ids: Iterable<string>,
    index: number,
    change: (current: PrototypeInteraction) => PrototypeInteraction,
    coalesceKey?: string
  ): void {
    edit(
      'Edit interaction',
      ids,
      ({ interactions }) =>
        index in interactions
          ? { interactions: interactions.map((item, at) => (at === index ? change(item) : item)) }
          : null,
      coalesceKey
    )
  }

  function removeInteraction(ids: Iterable<string>, index: number): void {
    edit('Remove interaction', ids, ({ interactions }) =>
      index in interactions ? { interactions: interactions.filter((_, at) => at !== index) } : null
    )
  }

  /** Replaces all of each layer's interactions. */
  function setInteractions(ids: Iterable<string>, interactions: PrototypeInteraction[]): void {
    edit('Edit interactions', ids, (node) => (canInteract(node) ? { interactions } : null))
  }

  /** What a link from `node` to `target` does: a layer of the same screen is scrolled to. */
  function linkTo(node: SceneNode, target: SceneNode): PrototypeLink {
    const within = screenOf(ctx.graph, node.id)
    const scrolls =
      within && target.id !== within.id && ctx.graph.isDescendant(target.id, within.id)
    const variants =
      node.type === 'COMPONENT' &&
      target.type === 'COMPONENT' &&
      node.parentId === target.parentId &&
      ctx.graph.getNode(node.parentId ?? '')?.type === 'COMPONENT_SET'
    if (variants) return { ...linkBase(target), navigation: 'CHANGE_TO' }
    if (!scrolls) return linkBase(target)
    const transition = { ...defaultPrototypeTransition(), style: 'SCROLL_ANIMATE' as const }
    return { ...linkBase(target), navigation: 'SCROLL_TO', transition }
  }

  function linkBase(target: SceneNode): PrototypeLink {
    return {
      type: 'NODE',
      targetId: target.id,
      navigation: 'NAVIGATE',
      transition: defaultPrototypeTransition()
    }
  }

  /**
   * Links layers to `targetId` with a click, as dragging from the Prototype tab's handle onto a
   * frame does. The first link of a page starts a flow at its screen.
   */
  function connectLayers(ids: Iterable<string>, targetId: string): boolean {
    const target = ctx.graph.getNode(targetId)
    const sources = [...ids].flatMap((id) => {
      const node = ctx.graph.getNode(id)
      return node && canInteract(node) && id !== targetId ? [node] : []
    })
    if (!target || sources.length === 0) return false
    const flow = flowForLink(
      ctx.graph,
      sources.map(({ id }) => id)
    )
    const changes = new Map<string, Partial<SceneNode>>()
    if (flow) changes.set(flow.screenId, { flowStart: flow.flowStart })
    for (const node of sources) {
      const interaction: PrototypeInteraction = {
        id: generateId(),
        trigger: { type: 'ON_CLICK' },
        actions: [linkTo(node, target)]
      }
      changes.set(node.id, {
        ...changes.get(node.id),
        interactions: [...node.interactions, interaction]
      })
    }
    write('Add connection', changes)
    return true
  }

  /** Points a layer's link at another layer, or at nothing with null, which leaves it for later. */
  function retargetLink(
    id: string,
    index: number,
    path: ActionPath,
    targetId: string | null
  ): void {
    updateInteraction([id], index, (current) => {
      const link = actionAt(current.actions, path)
      const actions = mapActionList(current.actions, (action) =>
        action === link && action.type === 'NODE' ? { ...action, targetId } : action
      )
      return { ...current, actions }
    })
  }

  /**
   * Starts a flow at each screen that starts none, named `Flow 1` and on; layers that are not
   * screens are left alone.
   */
  function addFlowStart(ids: Iterable<string>): void {
    const screens = [...ids].flatMap((id) => {
      const node = ctx.graph.getNode(id)
      return isScreen(ctx.graph, node) && !node.flowStart ? [node] : []
    })
    if (screens.length === 0) return
    recordEdit(ctx, { label: 'Add flow starting point', selection: 'keep' }, () => {
      for (const screen of screens) {
        const page = ctx.graph.closest(screen.id, (node) => node.type === 'CANVAS')
        const name = nextFlowName(ctx.graph, page?.id ?? ctx.state.currentPageId)
        ctx.graph.updateNode(screen.id, { flowStart: { name, description: '' } })
      }
    })
    ctx.requestRender()
  }

  /** Changes the name or description of the flows that start at `ids`. */
  function updateFlowStart(
    ids: Iterable<string>,
    change: Partial<Pick<PrototypeFlowStart, 'name' | 'description'>>
  ): void {
    edit('Edit flow starting point', ids, ({ flowStart }) =>
      flowStart ? { flowStart: { ...flowStart, ...change } } : null
    )
  }

  function removeFlowStart(ids: Iterable<string>): void {
    edit('Remove flow starting point', ids, ({ flowStart }) =>
      flowStart ? { flowStart: null } : null
    )
  }

  function setScrollDirection(ids: Iterable<string>, scrollDirection: ScrollDirection): void {
    edit('Set scrolling', ids, (node) =>
      canScroll(node) && node.scrollDirection !== scrollDirection ? { scrollDirection } : null
    )
  }

  function setScrollBehavior(ids: Iterable<string>, scrollBehavior: ScrollBehavior): void {
    edit('Set scroll position', ids, (node) =>
      node.scrollBehavior === scrollBehavior ? null : { scrollBehavior }
    )
  }

  /** Changes how frames open as overlays, each from its own settings or Figma's defaults. */
  function setOverlaySettings(ids: Iterable<string>, change: Partial<OverlaySettings>): void {
    edit('Set overlay', ids, (node) =>
      canScroll(node) ? { overlaySettings: { ...overlaySettings(node), ...change } } : null
    )
  }

  return {
    addInteraction,
    updateInteraction,
    removeInteraction,
    setInteractions,
    connectLayers,
    retargetLink,
    addFlowStart,
    updateFlowStart,
    removeFlowStart,
    setScrollDirection,
    setScrollBehavior,
    setOverlaySettings
  }
}
