import type { SceneGraph, SceneNode } from '@open-pencil/scene-graph'

import type { DesignElement } from '../types'

/** What an element's layer is called: the name the page gives it for a design tool, else its id, class, or tag. */
export function elementLayerName(element: DesignElement): string {
  const given = element.attrs['data-name']?.trim()
  return given || element.attrs.id || element.attrs.class || element.tagName
}

/** The empty frame an element becomes, which shows what lies outside it as a page does. */
export function createElementFrame(
  graph: SceneGraph,
  parentId: string,
  element: DesignElement
): SceneNode {
  return graph.createNode('FRAME', parentId, {
    name: elementLayerName(element),
    clipsContent: false
  })
}
