import { uniqBy } from 'es-toolkit/array'

import type { Effect, Fill, SceneGraph, SceneNode } from '@open-pencil/scene-graph'
import {
  annotationPropertyValue,
  type AnnotationProperty
} from '@open-pencil/scene-graph/annotations'
import { colorToCSS, colorToHex } from '@open-pencil/scene-graph/color'
import { referencedStyleIds } from '@open-pencil/scene-graph/shared-styles'

/** What inspecting lists under Layout, in order; a property the layer has no value for is left out. */
const LAYOUT_PROPERTIES = [
  'width',
  'height',
  'minWidth',
  'maxWidth',
  'minHeight',
  'maxHeight',
  'layoutMode',
  'alignItems',
  'itemSpacing',
  'padding',
  'gridColumnCount',
  'gridRowCount',
  'gridColumnGap',
  'gridRowGap',
  'gridColumnAnchorIndex',
  'gridRowAnchorIndex',
  'gridColumnSpan',
  'gridRowSpan',
  'cornerRadius',
  'strokeWeight',
  'opacity',
  'mainComponent'
] as const satisfies readonly AnnotationProperty[]

const TYPOGRAPHY_PROPERTIES = [
  'textStyleId',
  'fontFamily',
  'fontStyle',
  'fontWeight',
  'fontSize',
  'lineHeight',
  'letterSpacing',
  'textAlignHorizontal'
] as const satisfies readonly AnnotationProperty[]

export interface InspectedValue {
  property: AnnotationProperty
  value: string
}

function values(
  graph: SceneGraph,
  node: SceneNode,
  properties: readonly AnnotationProperty[]
): InspectedValue[] {
  return properties.flatMap((property) => {
    const value = annotationPropertyValue(graph, node, property)
    return value === null ? [] : [{ property, value }]
  })
}

export function inspectedLayout(graph: SceneGraph, node: SceneNode): InspectedValue[] {
  return values(graph, node, LAYOUT_PROPERTIES)
}

export function inspectedTypography(graph: SceneGraph, node: SceneNode): InspectedValue[] {
  return node.type === 'TEXT' ? values(graph, node, TYPOGRAPHY_PROPERTIES) : []
}

export interface InspectedPaint {
  key: string
  list: 'fills' | 'strokes'
  paint: Fill
  /** The color as CSS writes it, or null for a gradient, image, or other paint. */
  css: string | null
  /** The variable that gives the color. */
  variable: string | null
}

/** The visible fills and strokes of a layer, topmost first as the panels list them. */
export function inspectedPaints(graph: SceneGraph, node: SceneNode): InspectedPaint[] {
  return (['fills', 'strokes'] as const).flatMap((list) =>
    node[list]
      .flatMap((paint, index): InspectedPaint[] => {
        if (!paint.visible) return []
        const variable = graph.variables.get(node.boundVariables[`${list}/${index}/color`] ?? '')
        return [
          {
            key: `${list}/${index}`,
            list,
            paint,
            css: paint.type === 'SOLID' ? colorCSS(paint.color, paint.opacity) : null,
            variable: variable?.name ?? null
          }
        ]
      })
      .toReversed()
  )
}

function colorCSS(color: Fill['color'], opacity: number): string {
  return opacity >= 1 ? colorToHex(color) : colorToCSS({ ...color, a: opacity })
}

const rounded = (value: number) => Math.round(value * 100) / 100

/** An effect's numbers: a shadow's as CSS writes them, a blur's radius. */
export function effectSummary(effect: Effect): string {
  const { type, offset, radius, spread, color } = effect
  if (type === 'DROP_SHADOW' || type === 'INNER_SHADOW') {
    const lengths = [offset.x, offset.y, radius, spread].map((value) => `${rounded(value)}px`)
    return `${lengths.join(' ')} ${colorCSS(color, color.a)}`
  }
  return radius > 0 ? `${rounded(radius)}px` : ''
}

export interface InspectedToken {
  id: string
  kind: 'style' | 'variable'
  name: string
}

/** The shared styles and variables a layer takes values from, each once. */
export function inspectedTokens(graph: SceneGraph, node: SceneNode): InspectedToken[] {
  const styles = referencedStyleIds(node).flatMap((id): InspectedToken[] => {
    const style = graph.getNode(id)
    return style ? [{ id, kind: 'style', name: style.name }] : []
  })
  const variables = Object.values(node.boundVariables).flatMap((id): InspectedToken[] => {
    const variable = graph.variables.get(id)
    return variable ? [{ id, kind: 'variable', name: variable.name }] : []
  })
  return uniqBy([...styles, ...variables], ({ id }) => id)
}
