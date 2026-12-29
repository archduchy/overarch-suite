import type { SceneGraph } from '../graph'
import type { SceneNode } from '../types'
import { easingPreset } from '../variables/easing'
import type { OverlaySettings, PrototypeInteraction, PrototypeTransition } from './types'

/** The settings a frame opens as an overlay with until it is given its own, as in Figma. */
export const DEFAULT_OVERLAY: Readonly<OverlaySettings> = Object.freeze({
  position: 'CENTER',
  closeOnClickOutside: false,
  background: null
})

/** The black Figma puts behind an overlay when its background is turned on. */
export const OVERLAY_BACKGROUND = { r: 0, g: 0, b: 0, a: 0.25 } as const

export function overlaySettings(node: Pick<SceneNode, 'overlaySettings'>): OverlaySettings {
  return node.overlaySettings ?? DEFAULT_OVERLAY
}

/** The animation a new link has: Instant, with the duration and easing Figma starts others at. */
export function defaultPrototypeTransition(): PrototypeTransition {
  return { style: 'NONE', duration: 0.3, easing: easingPreset('OUT_CUBIC') }
}

/** The interaction a new link has, going to `targetId` on a click. */
export function defaultInteraction(id: string, targetId: string | null): PrototypeInteraction {
  return {
    id,
    trigger: { type: 'ON_CLICK' },
    actions: [
      {
        type: 'NODE',
        targetId,
        navigation: 'NAVIGATE',
        transition: defaultPrototypeTransition()
      }
    ]
  }
}

const SCREEN_TYPES: ReadonlySet<SceneNode['type']> = new Set([
  'FRAME',
  'COMPONENT',
  'INSTANCE',
  'GROUP'
])

/** Whether a layer is one a prototype can show by itself: a frame on the page or in a section. */
export function isScreen(graph: SceneGraph, node: SceneNode | undefined): node is SceneNode {
  if (!node || !SCREEN_TYPES.has(node.type) || node.internalOnly) return false
  const parent = node.parentId ? graph.getNode(node.parentId) : undefined
  return parent?.type === 'CANVAS' || parent?.type === 'SECTION'
}

/** The screen a layer is on, itself included, or undefined for a layer on none. */
export function screenOf(graph: SceneGraph, nodeId: string): SceneNode | undefined {
  return graph.closest(nodeId, (node) => isScreen(graph, node)) ?? undefined
}

/** A page's screens in layer order, those in sections included. */
export function pageScreens(graph: SceneGraph, pageId: string): SceneNode[] {
  return graph.getChildren(pageId).flatMap((node) => {
    if (node.type === 'SECTION') return pageScreens(graph, node.id)
    return isScreen(graph, node) ? [node] : []
  })
}

/** A page's flows, in the order Figma lists them. */
export function pageFlows(graph: SceneGraph, pageId: string): SceneNode[] {
  const position = (node: SceneNode) => node.flowStart?.position ?? ''
  // Array sort is stable, so flows without a position keep layer order.
  return pageScreens(graph, pageId)
    .filter((node) => node.flowStart)
    .sort((a, b) => {
      if (position(a) === position(b)) return 0
      return position(a) < position(b) ? -1 : 1
    })
}

/** The name a page's next flow gets: `Flow 1`, `Flow 2`, and on. */
export function nextFlowName(graph: SceneGraph, pageId: string): string {
  const names = new Set(pageFlows(graph, pageId).map((node) => node.flowStart?.name))
  let number = 1
  while (names.has(`Flow ${number}`)) number++
  return `Flow ${number}`
}

/**
 * Gives the flows of copied layers the page's next free names where another flow of the page has
 * theirs, so a copied screen starts a flow that can be told from the one it copies.
 */
export function nameCopiedFlows(graph: SceneGraph, copyIds: readonly string[]): void {
  for (const id of copyIds) {
    const copy = graph.getNode(id)
    const pageId = graph.pageOf(id)
    if (!copy || !pageId) continue
    const screens = copy.type === 'SECTION' ? pageScreens(graph, id) : [copy]
    for (const { id: screenId, flowStart } of screens) {
      if (!flowStart) continue
      const taken = pageFlows(graph, pageId).some(
        (flow) => flow.id !== screenId && flow.flowStart?.name === flowStart.name
      )
      if (!taken) continue
      const name = nextFlowName(graph, pageId)
      graph.updateNode(screenId, { flowStart: { ...flowStart, name } })
    }
  }
}
