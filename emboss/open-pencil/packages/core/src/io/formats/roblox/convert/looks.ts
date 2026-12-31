import { sortBy } from 'es-toolkit/array'

import type { Effect, SceneGraph, SceneNode } from '@open-pencil/scene-graph'
import { getWorldMatrix } from '@open-pencil/scene-graph/coordinate'
import type { VisualBounds } from '@open-pencil/scene-graph/geometry'
import { clippedChildren, isVisibleMask, maskRuns } from '@open-pencil/scene-graph/masks'
import { isLayerContainer } from '@open-pencil/scene-graph/node-defaults'
import { isClippedToBelow } from '@open-pencil/scene-graph/pictures'

import {
  localPaintBounds,
  mapVisualBounds,
  subtreeRenderBounds
} from '#core/geometry/render-bounds'
import { LONGEST_PICTURE_SIDE } from '#core/io/formats/roblox/pictures/tiles'
import { robloxSettings } from '#core/io/formats/roblox/settings'

import {
  blends,
  hasNativeCorners,
  nativeFill,
  nativeShadows,
  plainStroke,
  shownPaints
} from './paint'
import { clipOf, cutByEdge, overlaps } from './place'
import { slantedBox } from './slant'

/** Effects that change everything a layer draws, which Roblox has none like. */
const WHOLE_LAYER_EFFECTS: ReadonlySet<Effect['type']> = new Set<Effect['type']>([
  'LAYER_BLUR',
  'FOREGROUND_BLUR',
  'NOISE',
  'TEXTURE',
  'SHADER'
])
/** Effects that show what is behind the layer. */
const BACKDROP_EFFECTS: ReadonlySet<Effect['type']> = new Set<Effect['type']>([
  'BACKGROUND_BLUR',
  'GLASS'
])

const shownEffects = (node: SceneNode) => node.effects.filter((effect) => effect.visible)

export function hasWholeLayerEffect(node: SceneNode): boolean {
  return shownEffects(node).some(({ type }) => WHOLE_LAYER_EFFECTS.has(type))
}

/** Whether a layer's own fills, strokes, or effects mix with what is behind it. */
export function paintNeedsBackdrop(node: SceneNode): boolean {
  return (
    shownEffects(node).some((effect) => BACKDROP_EFFECTS.has(effect.type) || blends(effect)) ||
    shownPaints(node.fills).some(blends) ||
    shownPaints(node.strokes).some(blends)
  )
}

/** Whether a layer has a look of its own besides what it holds. */
export function isPainted(node: SceneNode): boolean {
  return (
    shownPaints(node.fills).length > 0 ||
    shownPaints(node.strokes).length > 0 ||
    shownEffects(node).length > 0
  )
}

export function shownChildren(graph: SceneGraph, node: SceneNode): SceneNode[] {
  return node.childIds
    .flatMap((id) => graph.getNode(id) ?? [])
    .filter((child) => child.visible && child.type !== 'SLICE')
}

/** What a layer and all it holds draw, in the screen's pixels, before anything clips it. */
export function drawnBounds(graph: SceneGraph, node: SceneNode): VisualBounds | null {
  return node.visible && node.opacity > 0
    ? subtreeRenderBounds(graph, node, getWorldMatrix(node, graph), { reach: 'figma' })
    : null
}

/** Whether a turned or slanted frame cuts something it holds, which Roblox cannot. */
export function cutsTurned(graph: SceneGraph, node: SceneNode): boolean {
  const clip = clipOf(graph, node)
  if (!clip || clip.upright) return false
  return shownChildren(graph, node).some((child) => {
    const bounds = drawnBounds(graph, child)
    return bounds ? cutByEdge(clip, bounds) : false
  })
}

/** Whether a container casts the shadow of what it holds, for want of a fill of its own. */
export function castsWhatItHolds(node: SceneNode): boolean {
  return (
    isLayerContainer(node) &&
    shownPaints(node.fills).length === 0 &&
    shownEffects(node).some(({ type }) => type.endsWith('SHADOW'))
  )
}

/** What a layer's own fills, strokes, and shadows cover, in the screen's pixels. */
export function paintedBounds(graph: SceneGraph, node: SceneNode): VisualBounds | null {
  const own = localPaintBounds(node, true)
  return own && mapVisualBounds(getWorldMatrix(node, graph), own)
}

/** Whether a box's or shape's own look can be a Roblox object's, whatever its place. */
export function hasNativeLook(node: SceneNode): boolean {
  const shadows = nativeShadows(node, 1)
  return (
    hasNativeCorners(node) &&
    nativeFill(node, 1) !== null &&
    plainStroke(node) !== null &&
    shadows !== null &&
    // A box without a fill casts the shadow of its border or of what it holds.
    (shadows.length === 0 || shownPaints(node.fills).length > 0)
  )
}

const NEARLY_ROUND = 0.01
const FULL_TURN = Math.PI * 2

/** Whether a layer is an outline Roblox has: a box, a full circle, or a straight line. */
export function hasNativeShape(node: SceneNode): boolean {
  if (node.type === 'ELLIPSE') {
    const round = Math.abs(node.width - node.height) <= NEARLY_ROUND * node.width
    const arc = node.arcData
    const full =
      !arc ||
      (arc.innerRadius === 0 && arc.endingAngle - arc.startingAngle >= FULL_TURN - NEARLY_ROUND)
    return round && full
  }
  return node.type === 'RECTANGLE' || node.type === 'ROUNDED_RECTANGLE' || node.type === 'LINE'
}

/** Whether a layer has to be an object of its own: one that scrolls, or one with its own choices. */
export const standsAlone = (node: SceneNode) =>
  node.scrollDirection !== 'NONE' || Object.keys(robloxSettings(node)).length > 0

function descendants(graph: SceneGraph, node: SceneNode): SceneNode[] {
  return shownChildren(graph, node).flatMap((child) => [child, ...descendants(graph, child)])
}

export function holdsText(graph: SceneGraph, node: SceneNode): boolean {
  return node.type === 'TEXT' || descendants(graph, node).some(({ type }) => type === 'TEXT')
}

/**
 * Whether a layer is one drawing made of shapes, such as an icon, which is one picture rather
 * than a picture for each of its paths. One too large to stay sharp is taken apart instead.
 */
export function isDrawing(graph: SceneGraph, node: SceneNode): boolean {
  if (isPainted(node)) return false
  const flow = shownChildren(graph, node).filter(
    ({ layoutPositioning }) => layoutPositioning !== 'ABSOLUTE'
  )
  if (node.layoutMode !== 'NONE' && flow.length > 1) return false
  const inside = descendants(graph, node)
  if (inside.some(standsAlone)) return false
  const shapes = inside.filter((layer) => !isLayerContainer(layer))
  const plain =
    inside.every(
      (layer) =>
        layer.type !== 'TEXT' &&
        !(isLayerContainer(layer) && isPainted(layer)) &&
        !paintNeedsBackdrop(layer) &&
        !blends(layer)
    ) &&
    shapes.some(
      (shape) => !(hasNativeShape(shape) && hasNativeLook(shape)) && !slantedBox(graph, shape)
    )
  const bounds = plain ? drawnBounds(graph, node) : null
  return (
    bounds !== null &&
    Math.max(bounds.maxX - bounds.minX, bounds.maxY - bounds.minY) <= LONGEST_PICTURE_SIDE
  )
}

/** A stretch of a container's children, from the bottom up, that only one picture can show. */
export interface PictureRun {
  start: number
  end: number
  /** Whether it is a layer with those clipped to it, and not masks with what they mask. */
  clips: boolean
}

/**
 * The masks among a container's children with what they mask, and the layers others are clipped to
 * with those: Roblox cuts to boxes alone, so each is one picture.
 */
export function pictureRuns(graph: SceneGraph, children: readonly SceneNode[]): PictureRun[] {
  const masked = maskRuns(children, isVisibleMask).map(({ start, end }) => ({
    start,
    end,
    clips: false
  }))
  const place = new Map(children.map(({ id }, index) => [id, index]))
  const clips = clippedChildren(graph, [...place.keys()])
  const clipped = [...(clips?.over ?? [])].flatMap(([base, over]) => {
    const start = place.get(base) ?? 0
    const end = (place.get(over[over.length - 1]) ?? start) + 1
    const inMask = masked.some((run) => run.start <= start && start < run.end)
    const shown = over.some((id) => graph.getNode(id)?.visible)
    return shown && !inMask ? [{ start, end, clips: true }] : []
  })
  return sortBy([...masked, ...clipped], [(run) => run.start])
}

const MOST_COMPARED = 80

/** Whether what a see-through layer draws lies over itself, so each part cannot fade by itself. */
export function fadesAsOne(graph: SceneGraph, node: SceneNode): boolean {
  const parts: VisualBounds[] = []
  for (const layer of [node, ...descendants(graph, node)]) {
    if (isVisibleMask(layer) || isClippedToBelow(layer)) return true
    if (isLayerContainer(layer) && !isPainted(layer)) continue
    const stroke = plainStroke(layer)
    const fills = shownPaints(layer.fills).length
    const strokeOverFill = fills > 0 && stroke !== 'none' && stroke?.align !== 'OUTSIDE'
    if (strokeOverFill || (fills > 0 && shownEffects(layer).length > 0)) return true
    const bounds = paintedBounds(graph, layer)
    if (!bounds) continue
    if (parts.length >= MOST_COMPARED || parts.some((part) => overlaps(part, bounds))) return true
    parts.push(bounds)
  }
  return false
}
