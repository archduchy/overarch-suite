import type { SceneGraph, SceneNode } from '@open-pencil/scene-graph'
import { behaviourOwner, readBehaviour, readListingPart } from '@open-pencil/scene-graph/behaviours'

import type { SectionName } from '@/components/ui/panel/sections'

/** Whether a component acts as a control, or a layer has a role in one's list. */
function behaves(node: SceneNode, graph: SceneGraph): boolean {
  const owner = behaviourOwner(graph, node)
  if (owner && readBehaviour(owner) !== null) return true
  return readListingPart(node) !== undefined
}

/**
 * The design controls of a layer that the simple editor leaves out until the layer has something
 * in them. Sections not named here show as they do in the full editor: those everyone needs, and
 * those that already show only for one kind of layer, such as an icon or a sticky note.
 */
const LAYER_SECTIONS = {
  status: (node) => node.status !== null,
  behaviour: behaves,
  constraints: (node) => node.horizontalConstraint !== 'MIN' || node.verticalConstraint !== 'MIN',
  layout: (node) => node.layoutMode !== 'NONE',
  effects: (node) => node.effects.length > 0 || node.effectStyleId !== null,
  'layout-guides': (node) => node.layoutGrids.length > 0 || node.gridStyleId !== null,
  // Presets for a frame's size are a choice to make, not something a layer has.
  'frame-preset': () => false
} as const satisfies Partial<Record<SectionName, (node: SceneNode, graph: SceneGraph) => boolean>>

export type LayerSection = keyof typeof LAYER_SECTIONS

/** What the whole file has, shown with nothing selected, that the simple editor only names. */
export const FILE_SECTIONS = [
  'variables',
  'styles',
  'components',
  'statuses',
  'document'
] as const satisfies readonly SectionName[]

export type FileSection = (typeof FILE_SECTIONS)[number]

export const LAYER_SECTION_NAMES = Object.keys(LAYER_SECTIONS) as LayerSection[]

/** Whether any of the layers has something in the section, so that the simple editor shows it. */
export function hasSection(
  name: LayerSection,
  nodes: readonly SceneNode[],
  graph: SceneGraph
): boolean {
  return nodes.some((node) => LAYER_SECTIONS[name](node, graph))
}
