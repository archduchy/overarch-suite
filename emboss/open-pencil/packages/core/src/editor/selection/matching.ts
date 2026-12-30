import { uniq } from 'es-toolkit'

import type { Fill, SceneNode } from '@open-pencil/scene-graph'
import { generatedFrameOwner } from '@open-pencil/scene-graph/generated'
import { instanceMainComponent } from '@open-pencil/scene-graph/instances'
import { isViewHidden } from '@open-pencil/scene-graph/view-hidden'

import type { EditorContext } from '#core/editor/types'

export type SameProperty = 'fill' | 'stroke' | 'effect' | 'textProperties' | 'font' | 'instance'

/** A layer's place under an ancestor: each step's name and which of the same-named siblings. */
type LayerPath = { name: string; index: number }[]

const MATCHING_CONTAINERS = new Set(['FRAME', 'COMPONENT', 'INSTANCE', 'GROUP', 'SECTION'])

function rounded(value: unknown): string {
  return JSON.stringify(value, (_key, item: unknown) =>
    typeof item === 'number' ? Math.round(item * 1000) / 1000 : item
  )
}

function paint(fill: Fill) {
  return [
    fill.type,
    fill.color,
    fill.opacity,
    fill.blendMode ?? 'NORMAL',
    fill.gradientStops,
    fill.imageHash,
    fill.videoHash
  ]
}

export function createSelectionMatchingActions(
  ctx: EditorContext,
  select: (ids: string[]) => void
) {
  /** What the property looks like on a layer, or undefined when the layer has none of it. */
  function signature(node: SceneNode, property: SameProperty): string | undefined {
    switch (property) {
      case 'fill': {
        const fills = node.fills.filter((fill) => fill.visible)
        return fills.length ? rounded(fills.map(paint)) : undefined
      }
      case 'stroke': {
        const strokes = node.strokes.filter((stroke) => stroke.visible)
        const sides = node.independentStrokeWeights
          ? [
              node.borderTopWeight,
              node.borderRightWeight,
              node.borderBottomWeight,
              node.borderLeftWeight
            ]
          : null
        return strokes.length
          ? rounded([strokes.map((s) => [...paint(s), s.weight, s.align]), sides])
          : undefined
      }
      case 'effect': {
        const effects = node.effects.filter((effect) => effect.visible)
        return effects.length
          ? rounded(
              effects.map((e) => [e.type, e.color, e.offset, e.radius, e.spread, e.blendMode])
            )
          : undefined
      }
      case 'textProperties':
        return node.type === 'TEXT'
          ? rounded([
              node.fontFamily,
              node.fontWeight,
              node.italic,
              node.fontSize,
              node.lineHeight,
              node.letterSpacing,
              node.textAlignHorizontal
            ])
          : undefined
      case 'font':
        return node.type === 'TEXT' ? node.fontFamily : undefined
      case 'instance':
        return node.type === 'INSTANCE' ? instanceMainComponent(ctx.graph, node)?.id : undefined
      default:
        return undefined
    }
  }

  function selectedNodes(): SceneNode[] {
    return [...ctx.state.selectedIds]
      .map((id) => ctx.graph.getNode(id))
      .filter((node) => node !== undefined)
  }

  /** The page's layers a click could reach: hidden, locked and internal subtrees are left out. */
  function reachableLayers(parentId: string, into: SceneNode[] = []): SceneNode[] {
    for (const node of ctx.graph.getChildren(parentId)) {
      if (!node.visible || node.locked || node.internalOnly) continue
      if (isViewHidden(ctx.graph, node.id)) continue
      into.push(node)
      if (!generatedFrameOwner(ctx.graph, node)) reachableLayers(node.id, into)
    }
    return into
  }

  function canSelectSame(property: SameProperty): boolean {
    return selectedNodes().some((node) => signature(node, property) !== undefined)
  }

  /** Selects every layer of the page whose property matches that of any selected layer. */
  function selectSame(property: SameProperty) {
    const sources = selectedNodes()
    const wanted = new Set(
      sources.map((node) => signature(node, property)).filter((value) => value !== undefined)
    )
    if (wanted.size === 0) return
    const matches = reachableLayers(ctx.state.currentPageId)
      .filter((node) => {
        const value = signature(node, property)
        return value !== undefined && wanted.has(value)
      })
      // A match around a selected layer would swallow it.
      .filter(
        (node) =>
          !sources.some(
            (source) => source.id !== node.id && ctx.graph.isDescendant(source.id, node.id)
          )
      )
      .map((node) => node.id)
    select(matches)
  }

  function step(node: SceneNode, parentId: string): LayerPath[number] {
    const sameName = ctx.graph.getChildren(parentId).filter((child) => child.name === node.name)
    return { name: node.name, index: sameName.findIndex((child) => child.id === node.id) }
  }

  function follow(root: SceneNode, path: LayerPath): SceneNode | undefined {
    let current: SceneNode | undefined = root
    for (const { name, index } of path) {
      current = ctx.graph
        .getChildren(current.id)
        .filter((child) => child.name === name)
        .at(index)
      if (!current || !current.visible || current.locked) return undefined
    }
    return current
  }

  /**
   * The layers at the same place in the frames beside the nearest ancestor that has any, matched
   * by name.
   */
  function matchingLayers(source: SceneNode): string[] {
    const path: LayerPath = []
    let node = source
    while (node.parentId && node.parentId !== ctx.state.currentPageId) {
      const ancestor = ctx.graph.getNode(node.parentId)
      if (!ancestor?.parentId) break
      path.unshift(step(node, ancestor.id))
      const matches = ctx.graph
        .getChildren(ancestor.parentId)
        .filter(
          (sibling) =>
            sibling.id !== ancestor.id &&
            sibling.visible &&
            !isViewHidden(ctx.graph, sibling.id) &&
            !sibling.locked &&
            MATCHING_CONTAINERS.has(sibling.type)
        )
        .map((sibling) => follow(sibling, path))
        .filter((match) => match !== undefined && match.type === source.type)
        .map((match) => (match as SceneNode).id)
      if (matches.length) return matches
      node = ancestor
    }
    return []
  }

  function canSelectMatchingLayers(): boolean {
    return selectedNodes().some(
      (node) => node.parentId !== null && node.parentId !== ctx.state.currentPageId
    )
  }

  function selectMatchingLayers() {
    const sources = selectedNodes()
    const matches = sources.flatMap(matchingLayers)
    if (matches.length === 0) return
    select(uniq([...sources.map((node) => node.id), ...matches]))
  }

  return { canSelectSame, selectSame, canSelectMatchingLayers, selectMatchingLayers }
}
