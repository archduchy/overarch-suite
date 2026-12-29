import { sumBy } from 'es-toolkit'

import { isLibraryCollection, type SceneGraph, type SceneNode } from '@open-pencil/scene-graph'
import { pageFlows } from '@open-pencil/scene-graph/prototype'
import { localStylesByType } from '@open-pencil/scene-graph/shared-styles'

import { fileComponents } from '@/app/libraries/browser/tree'

/**
 * What a layer or a file has that the simple panel does not show, which the line at its foot
 * names, so nobody wonders why a layer looks or acts as it does.
 */
export type MentionKind =
  | 'prototypeActions'
  | 'prototypeStart'
  | 'scrolling'
  | 'overlay'
  | 'motion'
  | 'linkedVariables'
  | 'layerNotes'
  | 'variables'
  | 'styles'
  | 'components'
  | 'prototypeStarts'
  | 'wideColours'

export interface Mention {
  kind: MentionKind
  count: number
}

function hasMotion(node: SceneNode): boolean {
  return (
    node.timeline !== null ||
    node.motionPresets.length > 0 ||
    Object.keys(node.keyframeTracks).length > 0
  )
}

function scrolls(node: SceneNode): boolean {
  return node.scrollDirection !== 'NONE' || node.scrollBehavior !== 'SCROLLS'
}

function found(mentions: readonly Mention[]): Mention[] {
  return mentions.filter(({ count }) => count > 0)
}

/** What the selected layers have between them that no section of the simple panel shows. */
export function layerMentions(nodes: readonly SceneNode[]): Mention[] {
  const having = (has: (node: SceneNode) => boolean) => nodes.filter(has).length
  return found([
    { kind: 'prototypeActions', count: sumBy(nodes, (node) => node.interactions.length) },
    { kind: 'prototypeStart', count: having((node) => node.flowStart !== null) },
    { kind: 'scrolling', count: having(scrolls) },
    { kind: 'overlay', count: having((node) => node.overlaySettings !== null) },
    { kind: 'motion', count: having(hasMotion) },
    {
      kind: 'linkedVariables',
      count: sumBy(nodes, (node) => Object.keys(node.boundVariables).length)
    },
    { kind: 'layerNotes', count: sumBy(nodes, (node) => node.annotations.length) }
  ])
}

/** What the file and the page in view have that the simple panel, with nothing selected, leaves out. */
export function fileMentions(
  graph: SceneGraph,
  pageId: string,
  colorSpace: 'srgb' | 'display-p3'
): Mention[] {
  const collections = [...graph.variableCollections.values()].filter(
    (collection) => !isLibraryCollection(collection)
  )
  return found([
    { kind: 'variables', count: sumBy(collections, ({ variableIds }) => variableIds.length) },
    {
      kind: 'styles',
      count: sumBy(Object.values(localStylesByType(graph)), (list) => list.length)
    },
    { kind: 'components', count: fileComponents(graph).length },
    { kind: 'prototypeStarts', count: pageFlows(graph, pageId).length },
    { kind: 'wideColours', count: colorSpace === 'display-p3' ? 1 : 0 }
  ])
}
