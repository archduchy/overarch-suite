import type { Canvas } from '@open-pencil/canvaskit'
import type { SceneGraph, SceneNode } from '@open-pencil/scene-graph'
import {
  annotatedLayersOnPage,
  annotationCategoryColor,
  annotationCategoryLabel,
  annotationPropertyValue,
  findAnnotationCategory,
  measurementLine,
  measurementLineBetween,
  type LayerAnnotation,
  type MeasurementEnd,
  type MeasurementLine
} from '@open-pencil/scene-graph/annotations'
import { getAxisAlignedWorldBounds } from '@open-pencil/scene-graph/coordinate'
import type { Color, Rect } from '@open-pencil/scene-graph/primitives'

import { cachedGlyphWidth } from '#core/canvas/labels/paragraphs'
import { drawMeasurementSegment, measurementText } from '#core/canvas/overlays/measurement'
import { dashEffect } from '#core/canvas/overlays/outline'
import type { RenderOverlays, SkiaRenderer } from '#core/canvas/renderer/skia'
import {
  MEASUREMENT_COLOR,
  MEASUREMENT_PILL_HEIGHT,
  MEASUREMENT_PILL_PADDING_X
} from '#core/constants'
import { worldXToScreen, worldYToScreen } from '#core/geometry/viewport'

import { placeAnnotationCards, sameAnnotation, type AnnotationCard } from './layout'
import type { AnnotationNames, AnnotationRef, MeasurementDraft, PlacedAnnotation } from './types'

const CARD_WIDTH = 220
const CARD_PADDING = 8
const CARD_RADIUS = 6
const ROW_GAP = 3
const FONT_SIZE = 11
const NAME_GAP = 10
const ACCENT_WIDTH = 3
const LEADER_DOT = 3
/** How far around a measurement's line a click takes it. */
const LINE_REACH = 4
const EXTENSION_DASH = 3
const INK = Float32Array.of(0.12, 0.12, 0.12, 1)
const FAINT_INK = Float32Array.of(0.42, 0.42, 0.42, 1)

type FontProvider = NonNullable<SkiaRenderer['fontProvider']>

interface CardLine {
  text: string
  ink: Float32Array
  weight: number
  /** What a property's value follows, on the same line. */
  name?: string
}

/** A card's lines, top to bottom: its category, its text, and each pinned property. */
function cardLines(
  graph: SceneGraph,
  node: SceneNode,
  note: LayerAnnotation,
  names: AnnotationNames | null | undefined
): CardLine[] {
  const lines: CardLine[] = []
  const category = findAnnotationCategory(graph, note.categoryId)
  if (category) {
    const preset = category.preset === null ? undefined : names?.categories[category.preset]
    lines.push({ text: preset ?? annotationCategoryLabel(category), ink: FAINT_INK, weight: 500 })
  }
  if (note.text) lines.push({ text: note.text, ink: INK, weight: 400 })
  for (const property of note.properties) {
    const value = annotationPropertyValue(graph, node, property)
    if (value === null) continue
    lines.push({
      name: names?.properties[property] ?? property,
      text: value,
      ink: INK,
      weight: 500
    })
  }
  return lines
}

interface MeasuredLine extends CardLine {
  height: number
  nameWidth: number
}

function measureLines(r: SkiaRenderer, provider: FontProvider, lines: readonly CardLine[]) {
  const width = CARD_WIDTH - CARD_PADDING * 2 - ACCENT_WIDTH
  let widest = 0
  const measured = lines.map((line): MeasuredLine => {
    const measure = (text: string, max: number, ink: Float32Array, weight: number) =>
      r.noteParagraphCache.measure(
        r.ck,
        provider,
        text,
        FONT_SIZE,
        max,
        ink,
        r.fontGeneration,
        weight
      )
    const nameWidth =
      line.name === undefined ? 0 : measure(line.name, width / 2, FAINT_INK, 400).width + NAME_GAP
    const text = measure(line.text, width - nameWidth, line.ink, line.weight)
    widest = Math.max(widest, nameWidth + text.width)
    return { ...line, height: text.height, nameWidth }
  })
  const height =
    measured.reduce((sum, line) => sum + line.height + ROW_GAP, 0) - ROW_GAP + CARD_PADDING * 2
  // Text that fits its measured width exactly may break once the width is rounded down.
  return {
    lines: measured,
    size: { width: Math.ceil(widest) + 1 + CARD_PADDING * 2 + ACCENT_WIDTH, height }
  }
}

function screenRect(r: SkiaRenderer, node: SceneNode, graph: SceneGraph): Rect {
  const bounds = getAxisAlignedWorldBounds(node, graph)
  return {
    x: worldXToScreen(r, bounds.x),
    y: worldYToScreen(r, bounds.y),
    width: bounds.width * r.zoom,
    height: bounds.height * r.zoom
  }
}

/** The outermost layer around `node` on its page or section, beside which its cards go. */
function outerFrame(graph: SceneGraph, node: SceneNode): SceneNode {
  let outer = node
  while (outer.parentId) {
    const parent = graph.getNode(outer.parentId)
    if (!parent || parent.type === 'CANVAS' || parent.type === 'SECTION') break
    outer = parent
  }
  return outer
}

function isShown(graph: SceneGraph, node: SceneNode): boolean {
  return graph.closest(node.id, (layer) => !layer.visible) === undefined
}

function setPaint(r: SkiaRenderer, kind: 'auxFill' | 'auxStroke', color: Color): void {
  r[kind].setColorComponents(color.r, color.g, color.b, color.a)
}

interface Card extends AnnotationCard {
  lines: MeasuredLine[]
  color: Color
}

function drawCard(
  r: SkiaRenderer,
  canvas: Canvas,
  provider: FontProvider,
  { rect }: PlacedAnnotation,
  { lines, color }: Card,
  hovered: boolean
): void {
  const round = (left: number, right: number) =>
    r.ck.RRectXY(r.ck.LTRBRect(left, rect.y, right, rect.y + rect.height), CARD_RADIUS, CARD_RADIUS)
  const right = rect.x + rect.width
  r.auxFill.setColor(r.ck.WHITE)
  canvas.drawRRect(round(rect.x, right), r.auxFill)
  // The category's color, as a strip along the card's start.
  setPaint(r, 'auxFill', color)
  canvas.save()
  canvas.clipRRect(round(rect.x, right), r.ck.ClipOp.Intersect, true)
  canvas.drawRect(
    r.ck.LTRBRect(rect.x, rect.y, rect.x + ACCENT_WIDTH, rect.y + rect.height),
    r.auxFill
  )
  canvas.restore()
  setPaint(r, 'auxStroke', color)
  r.auxStroke.setPathEffect(null)
  r.auxStroke.setStrokeWidth(hovered ? 2 : 1)
  canvas.drawRRect(round(rect.x, right), r.auxStroke)

  const x = rect.x + ACCENT_WIDTH + CARD_PADDING
  const width = right - CARD_PADDING - x + 1
  let y = rect.y + CARD_PADDING
  const draw = (text: string, ink: Float32Array, weight: number, left: number, max: number) =>
    r.noteParagraphCache.draw(
      r.ck,
      canvas,
      provider,
      text,
      FONT_SIZE,
      max,
      ink,
      r.fontGeneration,
      left,
      y,
      weight
    )
  for (const line of lines) {
    if (line.name !== undefined) draw(line.name, FAINT_INK, 400, x, width / 2)
    draw(line.text, line.ink, line.weight, x + line.nameWidth, width - line.nameWidth)
    y += line.height + ROW_GAP
  }
}

/** The page's notes as cards beside their frames, each joined to its layer by a line. */
function drawNotes(
  r: SkiaRenderer,
  canvas: Canvas,
  graph: SceneGraph,
  overlays: RenderOverlays,
  pageId: string
): PlacedAnnotation[] {
  const provider = r.fontProvider
  if (!provider) return []
  const cards: Card[] = []
  for (const node of annotatedLayersOnPage(graph, pageId)) {
    if (!isShown(graph, node)) continue
    const layer = screenRect(r, node, graph)
    const frame = screenRect(r, outerFrame(graph, node), graph)
    for (const [index, note] of node.annotations.entries()) {
      const { lines, size } = measureLines(
        r,
        provider,
        cardLines(graph, node, note, overlays.annotationNames)
      )
      if (lines.length === 0) continue
      const ref: AnnotationRef = { kind: 'annotation', nodeId: node.id, index }
      const color = annotationCategoryColor(findAnnotationCategory(graph, note.categoryId))
      cards.push({ ref, layer, frame, size, lines, color })
    }
  }
  const byRef = new Map(cards.map((card) => [card.ref, card]))
  const placed = placeAnnotationCards(cards)
  for (const annotation of placed) {
    const card = byRef.get(annotation.ref)
    if (!card) continue
    const hovered = sameAnnotation(annotation.ref, overlays.annotations?.hovered)
    const { leader, rect } = annotation
    if (!leader) {
      const radius = rect.width / 2
      setPaint(r, 'auxFill', card.color)
      canvas.drawCircle(rect.x + radius, rect.y + radius, radius + (hovered ? 1 : 0), r.auxFill)
      continue
    }
    setPaint(r, 'auxStroke', card.color)
    r.auxStroke.setPathEffect(null)
    r.auxStroke.setStrokeWidth(1)
    canvas.drawLine(leader.from.x, leader.from.y, leader.to.x, leader.to.y, r.auxStroke)
    setPaint(r, 'auxFill', card.color)
    canvas.drawCircle(leader.from.x, leader.from.y, LEADER_DOT, r.auxFill)
    drawCard(r, canvas, provider, annotation, card, hovered)
  }
  // The ones drawn last lie on top.
  return placed.toReversed()
}

function drawExtension(r: SkiaRenderer, canvas: Canvas, line: MeasurementLine): void {
  if (!line.extension) return
  const { at, from, to } = line.extension
  setPaint(r, 'auxStroke', MEASUREMENT_COLOR)
  r.auxStroke.setStrokeWidth(1)
  r.auxStroke.setPathEffect(dashEffect(r, EXTENSION_DASH, EXTENSION_DASH))
  if (line.axis === 'x') {
    const x = worldXToScreen(r, at)
    canvas.drawLine(x, worldYToScreen(r, from), x, worldYToScreen(r, to), r.auxStroke)
  } else {
    const y = worldYToScreen(r, at)
    canvas.drawLine(worldXToScreen(r, from), y, worldXToScreen(r, to), y, r.auxStroke)
  }
  r.auxStroke.setPathEffect(null)
}

/** Draws a measurement's line; returns what a click on it takes: its value, then its line. */
function drawLine(
  r: SkiaRenderer,
  canvas: Canvas,
  line: MeasurementLine,
  freeText: string
): Rect[] {
  drawExtension(r, canvas, line)
  const segment = {
    axis: line.axis,
    from: line.from,
    to: line.to,
    cross: line.cross,
    value: line.distance,
    text: freeText
  }
  drawMeasurementSegment(r, canvas, segment)
  const horizontal = line.axis === 'x'
  const [a, b] = horizontal
    ? [worldXToScreen(r, line.from), worldXToScreen(r, line.to)]
    : [worldYToScreen(r, line.from), worldYToScreen(r, line.to)]
  const cross = horizontal ? worldYToScreen(r, line.cross) : worldXToScreen(r, line.cross)
  const start = Math.min(a, b)
  const length = Math.abs(b - a)
  const thickness = LINE_REACH * 2
  const along = horizontal
    ? { x: start, y: cross - LINE_REACH, width: length, height: thickness }
    : { x: cross - LINE_REACH, y: start, width: thickness, height: length }
  const font = r.chromeFonts.size
  if (!font) return [along]
  const width = cachedGlyphWidth(r, font, measurementText(segment)) + MEASUREMENT_PILL_PADDING_X * 2
  const middle = start + length / 2
  const center = horizontal ? { x: middle, y: cross } : { x: cross, y: middle }
  const pill = {
    x: center.x - width / 2,
    y: center.y - MEASUREMENT_PILL_HEIGHT / 2,
    width,
    height: MEASUREMENT_PILL_HEIGHT
  }
  return [pill, along]
}

/** Marks the edge of a layer a measurement would start or end at. */
function drawEdge(
  r: SkiaRenderer,
  canvas: Canvas,
  graph: SceneGraph,
  { nodeId, side }: MeasurementEnd
): void {
  const node = graph.getNode(nodeId)
  if (!node) return
  const { x, y, width, height } = screenRect(r, node, graph)
  setPaint(r, 'auxStroke', MEASUREMENT_COLOR)
  r.auxStroke.setPathEffect(null)
  r.auxStroke.setStrokeWidth(1)
  canvas.drawRect(r.ck.LTRBRect(x, y, x + width, y + height), r.auxStroke)
  r.auxStroke.setStrokeWidth(3)
  if (side === 'TOP' || side === 'BOTTOM') {
    const at = side === 'TOP' ? y : y + height
    canvas.drawLine(x, at, x + width, at, r.auxStroke)
  } else {
    const at = side === 'LEFT' ? x : x + width
    canvas.drawLine(at, y, at, y + height, r.auxStroke)
  }
}

function drawDraft(
  r: SkiaRenderer,
  canvas: Canvas,
  graph: SceneGraph,
  { start, end, offset }: MeasurementDraft
): void {
  drawEdge(r, canvas, graph, start)
  if (!end) return
  drawEdge(r, canvas, graph, end)
  const from = graph.getNode(start.nodeId)
  const to = graph.getNode(end.nodeId)
  if (!from || !to) return
  const line = measurementLineBetween(
    { bounds: getAxisAlignedWorldBounds(from, graph), side: start.side },
    { bounds: getAxisAlignedWorldBounds(to, graph), side: end.side },
    offset
  )
  if (line) drawLine(r, canvas, line, '')
}

function drawSavedMeasurements(
  r: SkiaRenderer,
  canvas: Canvas,
  graph: SceneGraph,
  pageId: string
): PlacedAnnotation[] {
  const hits: PlacedAnnotation[] = []
  for (const measurement of graph.getNode(pageId)?.measurements ?? []) {
    const { id, start, end, freeText } = measurement
    const layers = [graph.getNode(start.nodeId), graph.getNode(end.nodeId)]
    if (!layers.every((node) => node && isShown(graph, node))) continue
    const line = measurementLine(graph, pageId, measurement)
    if (!line) continue
    for (const rect of drawLine(r, canvas, line, freeText))
      hits.unshift({ ref: { kind: 'measurement', id }, rect })
  }
  return hits
}

/** Draws the page's saved measurements and notes, and the measurement being placed. */
export function drawAnnotations(
  r: SkiaRenderer,
  canvas: Canvas,
  graph: SceneGraph,
  overlays: RenderOverlays,
  pageId: string | null
): void {
  r.annotationHits = []
  if (pageId !== null && overlays.showAnnotations !== false) {
    const measurements = drawSavedMeasurements(r, canvas, graph, pageId)
    r.annotationHits = [...drawNotes(r, canvas, graph, overlays, pageId), ...measurements]
  }
  if (overlays.annotations?.draft) drawDraft(r, canvas, graph, overlays.annotations.draft)
}
