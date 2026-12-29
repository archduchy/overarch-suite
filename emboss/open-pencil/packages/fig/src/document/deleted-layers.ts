import type { InstanceOccurrence } from '#fig/instance-overrides/occurrence/types'
import { pick } from 'es-toolkit'

import type { SceneGraph } from '@open-pencil/scene-graph'
import { internalCanvas } from '@open-pencil/scene-graph/shared-styles'

import type { ComponentConstruction } from './components'

/** A component's place in its parent, which a move across the canvas would change. */
const PLACE_FIELDS = ['x', 'y', 'width', 'height', 'rotation', 'flipX', 'flipY'] as const

/** What placing components reads of the assembly state. */
interface PlacementState {
  graph: SceneGraph
  sources: ReadonlyMap<string, string>
  componentIds: ReadonlyMap<string, string>
  standIns: Set<string>
}

/** Where a component is built, and the layer it sat in when that was deleted. */
export interface ComponentPlace {
  parentId: string
  deletedFrom?: string[]
}

/**
 * Leaves out of the pages a load read the records whose layers were deleted since an earlier load
 * built them, with all they hold, so a deletion stands. Returns the layer deleted for each record
 * left out. A main component an instance still needs is built apart (`placeComponent`).
 */
export function leaveOutDeletedLayers(
  pages: readonly InstanceOccurrence[],
  { graph, sources }: Pick<PlacementState, 'graph' | 'sources'>
): Map<string, string> {
  const leftOut = new Map<string, string>()
  const deletedLayer = (sourceId: string): string | undefined => {
    const layer = sources.get(sourceId)
    return layer !== undefined && !graph.getNode(layer) ? layer : undefined
  }
  const leaveOut = (occurrence: InstanceOccurrence, layer: string): void => {
    leftOut.set(occurrence.sourceId, layer)
    for (const child of occurrence.children) leaveOut(child, layer)
  }
  const visit = (occurrence: InstanceOccurrence): void => {
    // An instance's copies and a component's layers follow what they belong to.
    if (occurrence.mainComponentId !== null || occurrence.properties.type === 'SYMBOL') return
    occurrence.children = occurrence.children.filter((child) => {
      const layer = deletedLayer(child.sourceId)
      if (layer) leaveOut(child, layer)
      return !layer
    })
    for (const child of occurrence.children) visit(child)
  }
  for (const page of pages) {
    const layer = deletedLayer(page.sourceId)
    if (layer) {
      leaveOut(page, layer)
      page.children = []
    } else visit(page)
  }
  return leftOut
}

/** The page and layers above a layer and the layer itself, outermost first. */
function layerPath(graph: SceneGraph, layerId: string): string[] {
  const path = [layerId]
  let parent = graph.getNode(layerId)?.parentId
  while (parent && parent !== graph.rootId) {
    path.unshift(parent)
    parent = graph.getNode(parent)?.parentId
  }
  return path
}

/**
 * Where to build a component. One deleted since a load built it, on its own or with what held it,
 * goes on the internal page, where Figma keeps one its instances still use; so does one whose
 * container was deleted before its page loaded, which goes back once that container does
 * (`returnStandIns`).
 */
export function placeComponent(
  { sourceId, parentSourceId, pageSourceId }: ComponentConstruction,
  { graph, sources, componentIds, standIns }: PlacementState,
  leftOut: ReadonlyMap<string, string>
): ComponentPlace {
  const former = sources.get(parentSourceId) ?? leftOut.get(parentSourceId)
  const parentId = former ?? sources.get(pageSourceId)
  const built = componentIds.get(sourceId)
  const isDeleted = built !== undefined && !graph.getNode(built)
  if (!isDeleted && parentId && graph.getNode(parentId)) return { parentId }
  if (!isDeleted) standIns.add(sourceId)
  return {
    parentId: internalCanvas(graph).id,
    ...(parentId && { deletedFrom: layerPath(graph, parentId) })
  }
}

/** Puts stand-ins whose containers an undo brought back in their places on the pages loading. */
export function returnStandIns(
  pages: readonly InstanceOccurrence[],
  { graph, sources, componentIds, standIns }: PlacementState
): void {
  const visit = (occurrence: InstanceOccurrence): void => {
    if (occurrence.mainComponentId !== null || occurrence.properties.type === 'SYMBOL') return
    const parent = sources.get(occurrence.sourceId)
    for (const child of occurrence.children) {
      const component = graph.getNode(componentIds.get(child.sourceId) ?? '')
      if (parent && component && standIns.delete(child.sourceId)) {
        // One the user has since put on a page of their own stays there.
        if (component.deletedFrom.length > 0) {
          const place = pick(component, PLACE_FIELDS)
          graph.reparentNode(component.id, parent)
          graph.updateNode(component.id, { ...place, deletedFrom: [] })
        }
      }
      visit(child)
    }
  }
  if (standIns.size > 0) graph.preserveSourceMetadataDuring(() => pages.forEach(visit))
}
