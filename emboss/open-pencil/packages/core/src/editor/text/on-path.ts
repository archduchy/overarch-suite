import type { SceneNode, TextPathData, VectorNetwork } from '@open-pencil/scene-graph'
import { DEFAULT_FONT_FAMILY } from '@open-pencil/scene-graph/constants'
import { getNodeLocalMatrix, getWorldMatrix } from '@open-pencil/scene-graph/coordinate'
import { faceStyleKey } from '@open-pencil/scene-graph/font-style'
import { computeAccurateBounds } from '@open-pencil/scene-graph/geometry'
import { overrideTarget } from '@open-pencil/scene-graph/instances'
import Matrix from '@open-pencil/scene-graph/matrix'
import type { Rect, Vector } from '@open-pencil/scene-graph/primitives'
import { transformVectorNetwork } from '@open-pencil/scene-graph/vector-network'

import { flattenNodesToVectorProps } from '#core/canvas/flatten'
import { recordEdit } from '#core/editor/history/edit'
import { newLayerDefaults } from '#core/editor/shapes/defaults'
import { fitEnclosingGroupsWithUndo } from '#core/editor/structure/group/bounds'
import type { EditorContext } from '#core/editor/types'
import { hasGlyphOutlines } from '#core/text/font/glyphs'
import {
  defaultTextPathStart,
  nearestArcPoint,
  sampleTextPath,
  textPathChain,
  textPathStartNear,
  type TextPathChain,
  type TextPathStart
} from '#core/text/path'

import { pathTextEditChanges } from './path-edit'

const LABEL = 'Text on path'

/** How near its outline a press takes a layer as the path to type on, in screen pixels. */
const PATH_REACH = 6

/** The layers text can run along: a drawn path, or a shape by its outline. */
const PATH_TYPES: ReadonlySet<SceneNode['type']> = new Set([
  'VECTOR',
  'ELLIPSE',
  'RECTANGLE',
  'POLYGON',
  'STAR',
  'LINE'
])

/** A layer's outline as text runs along it: `box` is in the layer's parent, `chain` inside it. */
interface LayerPath {
  box: Rect
  chain: TextPathChain
}

/** Whether `node` is a layer an edit may replace by text on its outline. */
function canCarryText(ctx: EditorContext, node: SceneNode): boolean {
  if (!PATH_TYPES.has(node.type) || node.locked || node.isMask || !node.parentId) return false
  const target = overrideTarget(ctx.graph, node)
  if (target && target.path.length > 0) return false
  return ctx.graph.getNode(node.parentId)?.type !== 'BOOLEAN_OPERATION'
}

/** The text and the path a selection of one of each holds. */
function textAndPath(ctx: EditorContext, nodes: readonly SceneNode[]) {
  if (nodes.length !== 2) return null
  const text = nodes.find((node) => node.type === 'TEXT' && !node.locked && !node.textPathData)
  const path = nodes.find((node) => canCarryText(ctx, node))
  if (!text || !path) return null
  const target = overrideTarget(ctx.graph, text)
  return target && target.path.length > 0 ? null : { text, path }
}

/** The layer's outline in its parent's axes, its rotation and flips applied. */
function outlineInParent(ctx: EditorContext, node: SceneNode): VectorNetwork | null {
  if (node.type === 'VECTOR') {
    return (
      node.vectorNetwork && transformVectorNetwork(getNodeLocalMatrix(node), node.vectorNetwork)
    )
  }
  const renderer = ctx.getRenderer()
  const flat = renderer && flattenNodesToVectorProps(renderer, ctx.graph, [node])
  if (!flat?.vectorNetwork) return null
  return transformVectorNetwork(Matrix.translated(flat.x, flat.y), flat.vectorNetwork)
}

function layerPath(ctx: EditorContext, node: SceneNode): LayerPath | null {
  const outline = outlineInParent(ctx, node)
  const chain = outline && textPathChain(outline)
  if (!chain) return null
  const bounds = computeAccurateBounds(chain.network)
  return {
    // A straight path has no height of its own, and the path is kept as part of a box that has.
    box: { ...bounds, width: Math.max(bounds.width, 1), height: Math.max(bounds.height, 1) },
    chain: {
      ...chain,
      network: transformVectorNetwork(Matrix.translated(-bounds.x, -bounds.y), chain.network)
    }
  }
}

/** The fields that set text on `path`, starting at `start`. */
function onPathFields(path: LayerPath, start: TextPathStart): Partial<SceneNode> {
  const { box } = path
  const textPathData: TextPathData = {
    network: path.chain.network,
    normalizedSize: { x: box.width, y: box.height },
    forward: true,
    ...start
  }
  return {
    ...box,
    rotation: 0,
    flipX: false,
    flipY: false,
    textAutoResize: 'NONE',
    textPathData,
    textPathBox: { x: 0, y: 0, width: box.width, height: box.height },
    derivedTextGlyphs: null
  }
}

/** Where the path's layer sat in its parent, which the text takes over. */
function placeFields(node: SceneNode): Partial<SceneNode> {
  return {
    horizontalConstraint: node.horizontalConstraint,
    verticalConstraint: node.verticalConstraint,
    layoutPositioning: node.layoutPositioning
  }
}

export function createTextOnPathActions(
  ctx: EditorContext,
  startTextEditing: (nodeId: string, madeBy?: string) => void
) {
  /** Replaces the path's layer by a text on it, made by `place` at its index in its parent. */
  function replacePath(path: SceneNode, place: (parentId: string, index: number) => string) {
    const parentId = path.parentId ?? ctx.state.currentPageId
    return ctx.undo.runBatch(LABEL, () => {
      const textId = recordEdit(ctx, { label: LABEL, selection: 'restore' }, () => {
        const index = ctx.graph.getNode(parentId)?.childIds.indexOf(path.id) ?? 0
        const id = place(parentId, index)
        ctx.graph.deleteNode(path.id)
        ctx.runLayoutForParents([parentId])
        ctx.setSelectedIds(new Set([id]))
        return id
      })
      fitEnclosingGroupsWithUndo(ctx, [parentId])
      return textId
    })
  }

  /** The layer when its outline is at a canvas point, with its path and that point along it. */
  function pathAt(layerId: string, x: number, y: number) {
    const node = ctx.graph.getNode(layerId)
    if (!node || !canCarryText(ctx, node)) return null
    const parent = node.parentId ? ctx.graph.getNode(node.parentId) : undefined
    const toParent =
      parent && parent.type !== 'CANVAS'
        ? Matrix.invert(getWorldMatrix(parent, ctx.graph))
        : Matrix.identity()
    const path = toParent && layerPath(ctx, node)
    if (!path) return null
    const inParent = Matrix.mapPoint(toParent, { x, y })
    const point: Vector = { x: inParent.x - path.box.x, y: inParent.y - path.box.y }
    const size = { x: path.box.width, y: path.box.height }
    const sampled = sampleTextPath(
      { network: path.chain.network, normalizedSize: size, tValue: 0, forward: true },
      { x: 0, y: 0, width: size.x, height: size.y }
    )
    if (!sampled) return null
    const near = nearestArcPoint(sampled, point.x, point.y)
    if (Math.hypot(near.x - point.x, near.y - point.y) > PATH_REACH / ctx.state.zoom) return null
    return { node, path, point }
  }

  /** Whether the text tool would type along the layer when pressed on it at a canvas point. */
  function canTypeOnPathAt(layerId: string, x: number, y: number): boolean {
    return pathAt(layerId, x, y) !== null
  }

  /**
   * Figma's text tool on a path: the layer pressed on its outline becomes a text running along it
   * from there, open for typing. False when the point is off its outline, or while the font's
   * outlines are not loaded, which the glyphs on a path are drawn from.
   */
  function typeOnPathAt(layerId: string, x: number, y: number): boolean {
    const hit = pathAt(layerId, x, y)
    if (!hit) return false
    if (!hasGlyphOutlines(DEFAULT_FONT_FAMILY, 'Regular')) {
      void ctx.loadFont(DEFAULT_FONT_FAMILY, 'Regular')
      return false
    }
    const start = textPathStartNear(hit.path.chain.network, hit.point)
    const nodeId = replacePath(hit.node, (parentId, index) => {
      const text = ctx.graph.createNode('TEXT', parentId, {
        ...newLayerDefaults('TEXT'),
        ...placeFields(hit.node),
        text: ''
      })
      ctx.graph.insertChildAt(text.id, parentId, index)
      ctx.graph.updateNode(text.id, onPathFields(hit.path, start))
      return text.id
    })
    // Typing nothing takes that step back, which leaves the path as it was.
    startTextEditing(nodeId, ctx.undo.peekUndo()?.id)
    return true
  }

  /** Whether the layers are one text and one path it can be put on. */
  function canPlaceTextOnPath(nodes: readonly SceneNode[]): boolean {
    const pair = textAndPath(ctx, nodes)
    if (!pair) return false
    const outline = pair.path.type === 'VECTOR' ? pair.path.vectorNetwork : null
    return pair.path.type !== 'VECTOR' || (outline !== null && textPathChain(outline) !== null)
  }

  /** Loads the glyph outlines the text needs on a path; false when its font has none here. */
  async function loadPathTextFont(nodes: readonly SceneNode[]): Promise<boolean> {
    const chosen = textAndPath(ctx, nodes)
    if (!chosen) return false
    const { graph } = ctx
    const face = [chosen.text.fontFamily, faceStyleKey(chosen.text)] as const
    if (hasGlyphOutlines(...face)) return true
    await ctx.loadFont(face[0], face[1], chosen.text.text)
    return ctx.graph === graph && hasGlyphOutlines(...face)
  }

  /**
   * Puts the selected text on the selected path, which it replaces, starting where its alignment
   * asks. Null when the selection is not one of each, or the text's font has no outlines here.
   */
  async function placeTextOnPath(nodes: readonly SceneNode[]): Promise<string | null> {
    return (await loadPathTextFont(nodes)) ? putTextOnPath(nodes) : null
  }

  /** `placeTextOnPath` once `loadPathTextFont` has loaded the font, with no wait. */
  function putTextOnPath(nodes: readonly SceneNode[]): string | null {
    const { graph } = ctx
    const pair = textAndPath(
      ctx,
      nodes.flatMap(({ id }) => graph.getNode(id) ?? [])
    )
    if (!pair || !hasGlyphOutlines(pair.text.fontFamily, faceStyleKey(pair.text))) return null
    const path = layerPath(ctx, pair.path)
    if (!path) return null
    const { text } = pair
    const oldParentId = text.parentId
    return replacePath(pair.path, (parentId, index) => {
      const start = defaultTextPathStart(path.chain, text.textAlignHorizontal)
      if (oldParentId !== parentId) graph.reparentNode(text.id, parentId)
      graph.insertChildAt(text.id, parentId, index)
      graph.updateNode(text.id, { ...placeFields(pair.path), ...onPathFields(path, start) })
      // Text on a path is one line.
      const line = text.text.replaceAll(/[\n\u2028]/g, ' ')
      graph.updateNode(text.id, { text: line, ...pathTextEditChanges(text, { text: line }) })
      if (oldParentId && oldParentId !== parentId) ctx.runLayoutForParents([oldParentId])
      return text.id
    })
  }

  return {
    canTypeOnPathAt,
    typeOnPathAt,
    canPlaceTextOnPath,
    loadPathTextFont,
    placeTextOnPath,
    putTextOnPath
  }
}
