import { colorToHex } from '../color'
import type { SceneGraph } from '../graph'
import type { Effect, Fill, SceneNode, TextLength } from '../types'
import { ANNOTATION_PROPERTIES, type AnnotationProperty } from './types'

type ReadValue = (node: SceneNode, graph: SceneGraph) => string | null

function rounded(value: number): string {
  return String(Math.round(value * 100) / 100)
}

function optional(value: number | null): string | null {
  return value === null ? null : rounded(value)
}

function sentence(value: string): string {
  const words = value.toLowerCase().replaceAll('_', ' ')
  return words.charAt(0).toUpperCase() + words.slice(1)
}

function joined(values: readonly string[]): string | null {
  return values.length > 0 ? values.join(', ') : null
}

function styleName(graph: SceneGraph, id: string | null): string | null {
  return id === null ? null : (graph.getNode(id)?.name ?? null)
}

function paintValue(paint: Fill): string {
  if (paint.type !== 'SOLID') return sentence(paint.type)
  const hex = colorToHex(paint.color)
  return paint.opacity < 1 ? `${hex} ${rounded(paint.opacity * 100)}%` : hex
}

function paints(list: 'fills' | 'strokes', style: 'fillStyleId' | 'strokeStyleId'): ReadValue {
  return (node, graph) => {
    const named = styleName(graph, node[style])
    if (named !== null) return named
    return joined(
      node[list].flatMap((paint, index) => {
        if (!paint.visible) return []
        const variable = graph.variables.get(node.boundVariables[`${list}/${index}/color`] ?? '')
        return [variable?.name ?? paintValue(paint)]
      })
    )
  }
}

function lengthValue({ value, unit }: TextLength): string {
  return unit === 'PERCENT' ? `${rounded(value)}%` : rounded(value)
}

function effectValue(effect: Effect): string {
  const type = sentence(effect.type)
  return effect.radius > 0 ? `${type} ${rounded(effect.radius)}` : type
}

/** One number while the sides agree, else each in CSS order. */
function sides(top: number, right: number, bottom: number, left: number): string {
  if (top === right && right === bottom && bottom === left) return rounded(top)
  if (top === bottom && right === left) return `${rounded(top)} ${rounded(right)}`
  return [top, right, bottom, left].map(rounded).join(' ')
}

function strokeWeight(node: SceneNode): string | null {
  if (node.strokes.length === 0) return null
  if (node.independentStrokeWeights) {
    return sides(
      node.borderTopWeight,
      node.borderRightWeight,
      node.borderBottomWeight,
      node.borderLeftWeight
    )
  }
  return rounded(node.strokes[0].weight)
}

function cornerRadius(node: SceneNode): string | null {
  if (node.independentCorners) {
    return sides(
      node.topLeftRadius,
      node.topRightRadius,
      node.bottomRightRadius,
      node.bottomLeftRadius
    )
  }
  return node.cornerRadius > 0 ? rounded(node.cornerRadius) : null
}

function alignment(node: SceneNode): string {
  const names = { MIN: 'Start', MAX: 'End' } as const
  const name = (align: string) =>
    align === 'MIN' || align === 'MAX' ? names[align] : sentence(align)
  return `${name(node.primaryAxisAlign)}, ${name(node.counterAxisAlign).toLowerCase()}`
}

function text(read: (node: SceneNode) => string | null): ReadValue {
  return (node) => (node.type === 'TEXT' ? read(node) : null)
}

function flex(read: (node: SceneNode) => string | null): ReadValue {
  return (node) =>
    node.layoutMode === 'HORIZONTAL' || node.layoutMode === 'VERTICAL' ? read(node) : null
}

function grid(read: (node: SceneNode) => string | null): ReadValue {
  return (node) => (node.layoutMode === 'GRID' ? read(node) : null)
}

function cell(read: (position: NonNullable<SceneNode['gridPosition']>) => number): ReadValue {
  return (node, graph) => {
    const parent = node.parentId ? graph.getNode(node.parentId) : undefined
    if (parent?.layoutMode !== 'GRID' || !node.gridPosition) return null
    return rounded(read(node.gridPosition))
  }
}

const VALUES: Readonly<Record<AnnotationProperty, ReadValue>> = {
  width: (node) => rounded(node.width),
  height: (node) => rounded(node.height),
  minWidth: (node) => optional(node.minWidth),
  maxWidth: (node) => optional(node.maxWidth),
  minHeight: (node) => optional(node.minHeight),
  maxHeight: (node) => optional(node.maxHeight),
  fills: paints('fills', 'fillStyleId'),
  strokes: paints('strokes', 'strokeStyleId'),
  strokeWeight,
  cornerRadius,
  opacity: (node) => `${rounded(node.opacity * 100)}%`,
  effects: (node, graph) =>
    styleName(graph, node.effectStyleId) ??
    joined(node.effects.filter((effect) => effect.visible).map(effectValue)),
  textStyleId: (node, graph) => (node.type === 'TEXT' ? styleName(graph, node.textStyleId) : null),
  fontFamily: text((node) => node.fontFamily),
  fontStyle: text((node) => node.fontStyle ?? (node.italic ? 'Italic' : 'Normal')),
  fontSize: text((node) => rounded(node.fontSize)),
  fontWeight: text((node) => rounded(node.fontWeight)),
  lineHeight: text((node) => (node.lineHeight ? lengthValue(node.lineHeight) : 'Auto')),
  letterSpacing: text((node) => lengthValue(node.letterSpacing)),
  textAlignHorizontal: text((node) => sentence(node.textAlignHorizontal)),
  layoutMode: (node) => (node.layoutMode === 'NONE' ? null : sentence(node.layoutMode)),
  alignItems: flex(alignment),
  itemSpacing: flex((node) =>
    node.primaryAxisAlign === 'SPACE_BETWEEN' ? 'Auto' : rounded(node.itemSpacing)
  ),
  padding: (node) =>
    node.layoutMode === 'NONE'
      ? null
      : sides(node.paddingTop, node.paddingRight, node.paddingBottom, node.paddingLeft),
  gridRowCount: grid((node) => rounded(node.gridTemplateRows.length)),
  gridColumnCount: grid((node) => rounded(node.gridTemplateColumns.length)),
  gridRowGap: grid((node) => rounded(node.gridRowGap)),
  gridColumnGap: grid((node) => rounded(node.gridColumnGap)),
  gridRowAnchorIndex: cell((position) => position.row),
  gridColumnAnchorIndex: cell((position) => position.column),
  gridRowSpan: cell((position) => position.rowSpan),
  gridColumnSpan: cell((position) => position.columnSpan),
  mainComponent: (node, graph) =>
    node.type === 'INSTANCE' ? (graph.getMainComponent(node.id)?.name ?? null) : null
}

/** What a pinned property of `node` reads now, or null when the layer has none. */
export function annotationPropertyValue(
  graph: SceneGraph,
  node: SceneNode,
  property: AnnotationProperty
): string | null {
  return VALUES[property](node, graph)
}

/** The properties `node` has a value for, which a note on it can pin. */
export function annotatableProperties(graph: SceneGraph, node: SceneNode): AnnotationProperty[] {
  return ANNOTATION_PROPERTIES.filter((property) => VALUES[property](node, graph) !== null)
}
