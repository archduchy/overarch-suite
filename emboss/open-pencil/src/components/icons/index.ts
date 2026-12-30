import type { Component } from 'vue'
import IconArrowUpRight from '~icons/lucide/arrow-up-right'
import IconComponentSet from '~icons/lucide/blocks'
import IconCircle from '~icons/lucide/circle'
import IconColumns from '~icons/lucide/columns-3'
import IconCombine from '~icons/lucide/combine'
import IconComponent from '~icons/lucide/component'
import IconInstance from '~icons/lucide/diamond'
import IconSpec from '~icons/lucide/file-text'
import IconAnimation from '~icons/lucide/film'
import IconFrame from '~icons/lucide/frame'
import IconWebPage from '~icons/lucide/globe'
import IconGrid from '~icons/lucide/grid-3x3'
import IconGroup from '~icons/lucide/group'
import IconHand from '~icons/lucide/hand'
import IconImage from '~icons/lucide/image'
import IconLasso from '~icons/lucide/lasso'
import IconSection from '~icons/lucide/layout-grid'
import IconMessageCircle from '~icons/lucide/message-circle'
import IconMessageSquareText from '~icons/lucide/message-square-text'
import IconMinus from '~icons/lucide/minus'
import IconMousePointer from '~icons/lucide/mouse-pointer'
import IconPaintBucket from '~icons/lucide/paint-bucket'
import IconPenTool from '~icons/lucide/pen-tool'
import IconPencil from '~icons/lucide/pencil'
import IconPipette from '~icons/lucide/pipette'
import IconRows from '~icons/lucide/rows-3'
import IconRuler from '~icons/lucide/ruler-dimension-line'
import IconScaling from '~icons/lucide/scaling'
import IconScissors from '~icons/lucide/scissors'
import IconShapes from '~icons/lucide/shapes'
import IconSlice from '~icons/lucide/slice'
import IconSmile from '~icons/lucide/smile'
import IconSpline from '~icons/lucide/spline'
import IconSplinePointer from '~icons/lucide/spline-pointer'
import IconSquare from '~icons/lucide/square'
import IconSlot from '~icons/lucide/square-dashed'
import IconBooleanExclude from '~icons/lucide/squares-exclude'
import IconBooleanIntersect from '~icons/lucide/squares-intersect'
import IconBooleanSubtract from '~icons/lucide/squares-subtract'
import IconBooleanUnion from '~icons/lucide/squares-unite'
import IconStar from '~icons/lucide/star'
import IconStickyNote from '~icons/lucide/sticky-note'
import IconTriangle from '~icons/lucide/triangle'
import IconType from '~icons/lucide/type'
import IconZoomIn from '~icons/lucide/zoom-in'

import type { Tool } from '@open-pencil/core'
import type { SceneNode } from '@open-pencil/scene-graph'
import type { ShapeWithTextType } from '@open-pencil/scene-graph/shape-with-text'
import { layerRole, type LayerOutline, type LayerRole } from '@open-pencil/vue/primitives/LayerTree'

import { outlineIcon } from './outlines'
import { SHAPE_KIND_ICONS } from './shapes'

export const toolIcons: Record<Tool, Component> = {
  SELECT: IconMousePointer,
  FRAME: IconFrame,
  SECTION: IconSection,
  SLICE: IconSlice,
  RECTANGLE: IconSquare,
  ELLIPSE: IconCircle,
  LINE: IconMinus,
  ARROW: IconArrowUpRight,
  POLYGON: IconTriangle,
  STAR: IconStar,
  PEN: IconPenTool,
  PENCIL: IconPencil,
  TEXT: IconType,
  STICKY: IconStickyNote,
  SPEC: IconSpec,
  SHAPE_WITH_TEXT: IconShapes,
  CONNECTOR: IconSpline,
  HAND: IconHand,
  COMMENT: IconMessageCircle,
  ANNOTATE: IconMessageSquareText,
  MEASURE: IconRuler,
  EYEDROPPER: IconPipette,
  SCALE: IconScaling,
  ZOOM: IconZoomIn,
  CUT: IconScissors,
  PAINT_BUCKET: IconPaintBucket,
  LASSO: IconLasso,
  VARIABLE_WIDTH: IconSplinePointer,
  SHAPE_BUILDER: IconCombine
}

export const NODE_ICONS: Partial<Record<string, typeof IconSquare>> = {
  SECTION: IconSection,
  SLICE: IconSlice,
  ELLIPSE: IconCircle,
  FRAME: IconFrame,
  GROUP: IconGroup,
  COMPONENT: IconComponent,
  COMPONENT_SET: IconComponentSet,
  INSTANCE: IconInstance,
  LINE: IconMinus,
  TEXT: IconType,
  VECTOR: IconPenTool,
  RECTANGLE: IconSquare,
  STICKY: IconStickyNote,
  SPEC: IconSpec,
  CONNECTOR: IconSpline
}

export const AUTO_LAYOUT_ICONS: Partial<Record<string, typeof IconSquare>> = {
  VERTICAL: IconRows,
  HORIZONTAL: IconColumns,
  GRID: IconGrid
}

/** Each boolean operation's glyph, for its layer row and the controls that choose it. */
export const BOOLEAN_ICONS: Record<NonNullable<SceneNode['booleanOperation']>, Component> = {
  UNION: IconBooleanUnion,
  SUBTRACT: IconBooleanSubtract,
  INTERSECT: IconBooleanIntersect,
  EXCLUDE: IconBooleanExclude
}

export const COMPONENT_TYPES = new Set(['COMPONENT', 'COMPONENT_SET', 'INSTANCE'])

export { IconFrame, IconSquare }

/**
 * The glyph for a layer: its kind, or its role as a slot, icon, or web page frame. A component
 * keeps its own glyph, a shape with text shows its kind, a layer that masks shows the mask glyph,
 * and a layer row's shape or vector shows its own outline, or the image glyph when it shows an
 * image, as in Figma.
 */
export function nodeIcon(node: {
  type: string
  layoutMode: string
  booleanOperation?: SceneNode['booleanOperation']
  role?: LayerRole
  shapeWithTextType?: ShapeWithTextType
  outline?: LayerOutline
  image?: boolean
  mask?: boolean
}) {
  if (node.role === 'slot') return IconSlot
  // Figma marks any masking layer, frames and text too, but marks images on shapes only.
  if (node.mask) return IconBooleanIntersect
  if (node.type === 'BOOLEAN_OPERATION') return BOOLEAN_ICONS[node.booleanOperation ?? 'UNION']
  if (node.type === 'SHAPE_WITH_TEXT' && node.shapeWithTextType) {
    return SHAPE_KIND_ICONS[node.shapeWithTextType]
  }
  if (node.outline) {
    if (node.image) return IconImage
    const icon = outlineIcon(node.outline)
    if (icon) return icon
  }
  if (node.role === 'icon' && node.type === 'FRAME') return IconSmile
  if (node.role === 'web-page' && node.type === 'FRAME') return IconWebPage
  if (node.role === 'lottie' && node.type === 'FRAME') return IconAnimation
  if (node.type === 'FRAME' && node.layoutMode !== 'NONE')
    return AUTO_LAYOUT_ICONS[node.layoutMode] ?? IconFrame
  return NODE_ICONS[node.type] ?? IconSquare
}

/** `nodeIcon` for a scene node, which carries its role in its data. */
export function sceneNodeIcon(node: SceneNode) {
  return nodeIcon({
    ...node,
    role: layerRole(node)
  })
}
