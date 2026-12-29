import { isEqual } from 'es-toolkit'

import type { SceneGraph, SceneNode } from '@open-pencil/scene-graph'
import { mapLinkTargets } from '@open-pencil/scene-graph/prototype'

/**
 * The layer fields added since libraries were first published, each with the value of a layer that
 * has none. A revision published before one lacks it, and its manifest was hashed without it, so
 * a field at this value is no part of an asset's content. A new `SceneNode` field belongs here.
 */
const LATER_FIELD_DEFAULTS = {
  interactions: [],
  scrollDirection: 'NONE',
  scrollBehavior: 'SCROLLS',
  overlaySettings: null,
  styleOrderKey: null,
  flowStart: null,
  prototypeDevice: null,
  prototypeBackground: null,
  annotations: [],
  measurements: [],
  annotationCategories: [],
  variableWidthPoints: []
} satisfies Partial<SceneNode>

/**
 * Later fields no use of an asset takes from it: a style's place in its list, and what a page,
 * its flows and prototype, and Dev Mode keep about the definition. Changing one offers nobody an
 * update.
 */
const UNSHARED_FIELDS: ReadonlySet<string> = new Set<keyof typeof LATER_FIELD_DEFAULTS>([
  'styleOrderKey',
  'flowStart',
  'prototypeDevice',
  'prototypeBackground',
  'annotations',
  'measurements',
  'annotationCategories'
])

const laterDefaults = new Map<string, unknown>(Object.entries(LATER_FIELD_DEFAULTS))

/** A stored layer with the fields added since it was published. */
export function withLaterFields(node: SceneNode): SceneNode {
  return { ...structuredClone(LATER_FIELD_DEFAULTS), ...node }
}

/** Whether a field says nothing about an asset, as it says nothing in a revision without it. */
export function isAbsentLaterField(key: string, value: unknown): boolean {
  if (UNSHARED_FIELDS.has(key)) return true
  return laterDefaults.has(key) && isEqual(value, laterDefaults.get(key))
}

/**
 * A layer's interactions as its asset's content compares them: each publish gives the layers of
 * its revision ids of their own, so the layers they go to are named by the ids that stay.
 */
export function comparedInteractions(
  graph: SceneGraph,
  interactions: SceneNode['interactions']
): SceneNode['interactions'] {
  return mapLinkTargets(interactions, (id) => graph.getNode(id)?.libraryLayerId ?? id)
}
