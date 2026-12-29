import type { SceneNode, Stroke } from '@open-pencil/scene-graph'

import { booleanOutlines } from './boolean/outline'
import { nextDefId, strokeReach, svgStrokeAttrs } from './defs'
import type { SVGExportContext } from './defs'
import { svg, svgElement, type SVGNode } from './node'
import {
  boxOutlinePath,
  geometryBlobToSVGPath,
  nodeOutlinePath,
  round,
  shapeWithTextOutlinePath
} from './paths'
import { outlineClips, type FillOutline } from './regions'

export type Attrs = Record<string, string | number | undefined>

/**
 * The closed outline an aligned stroke follows, as path data in the layer's box: a FigJam shape's,
 * an ellipse, polygon or star, a boolean's result, or a box with its corners for any other layer. Null for lines,
 * arcs, and vectors, whose strokes the canvas centres on their paths.
 */
function closedOutlinePath(node: SceneNode, ctx: SVGExportContext): string | null {
  switch (node.type) {
    case 'LINE':
    case 'VECTOR':
      return null
    case 'BOOLEAN_OPERATION':
      return (
        booleanOutlines(node, ctx)
          ?.map(({ d }) => d)
          .join('') ?? null
      )
    case 'SHAPE_WITH_TEXT':
      return shapeWithTextOutlinePath(node)
    case 'ELLIPSE':
      return node.arcData ? null : nodeOutlinePath(node)
    case 'POLYGON':
    case 'STAR':
      return nodeOutlinePath(node)
    default:
      return boxOutlinePath(node)
  }
}

/** The stroke an aligned stroke paints, when it is inside or outside a closed outline. */
export function alignedStroke(
  node: SceneNode,
  stroke: Stroke | undefined,
  ctx: SVGExportContext
): Stroke | null {
  if (!stroke || stroke.align === 'CENTER') return null
  return closedOutlinePath(node, ctx) === null ? null : stroke
}

/**
 * A stroke inside or outside the layer's outline, as the canvas draws it: centred at twice its
 * weight and clipped to the outline, or to everything around it.
 */
export function alignedStrokeElement(
  node: SceneNode,
  stroke: Stroke,
  strokeAttrs: Attrs,
  ctx: SVGExportContext
): SVGNode[] {
  const outline = closedOutlinePath(node, ctx)
  if (!outline) return []
  const kept = strokeSideAttrs(
    node,
    stroke,
    booleanOutlines(node, ctx) ?? outline,
    strokeReach(stroke, node),
    ctx
  )
  return [
    svg('path', {
      d: outline,
      fill: 'none',
      ...strokeAttrs,
      'stroke-width': round(stroke.weight * 2),
      ...kept
    })
  ]
}

/**
 * What keeps a stroke to its side of `outline`, a shape's one path or the several that together
 * make a layer's area: the attribute that clips it to them, or to what is around them within
 * `margin` of the layer's box.
 */
export function strokeSideAttrs(
  node: SceneNode,
  stroke: Stroke,
  outline: string | readonly FillOutline[],
  margin: number,
  ctx: SVGExportContext
): Attrs {
  const clipId = nextDefId(ctx, 'clip')
  const url = `url(#${clipId})`
  const single = typeof outline === 'string'
  if (stroke.align === 'INSIDE') {
    const clips = single ? [svg('path', { d: outline })] : outlineClips(outline)
    ctx.defs.push(svgElement('clipPath', { id: clipId }, clips))
    return { 'clip-path': url }
  }
  // A box wide enough for the stroke, its mitred tips included, with the outline cut out of it.
  const left = round(-margin)
  const top = round(-margin)
  const right = round(node.width + margin)
  const bottom = round(node.height + margin)
  const around = `M${left} ${top}H${right}V${bottom}H${left}Z`
  if (single) {
    const cut = svg('path', { d: around + outline, 'clip-rule': 'evenodd' })
    ctx.defs.push(svg('clipPath', { id: clipId }, cut))
    return { 'clip-path': url }
  }
  // Cutting by even-odd would reopen what an outline fills by nonzero winding, so a mask cuts.
  const region = { x: left, y: top, width: right - left, height: bottom - top }
  ctx.defs.push(
    svgElement('mask', { id: clipId, maskUnits: 'userSpaceOnUse', ...region }, [
      svg('path', { d: around, fill: '#fff' }),
      ...outline.map(({ d, windingRule }) =>
        svg('path', {
          d,
          fill: '#000',
          'fill-rule': windingRule === 'EVENODD' ? 'evenodd' : undefined
        })
      )
    ])
  )
  return { mask: url }
}

export function strokeGeometryElements(
  node: SceneNode,
  strokeAttrs: Attrs,
  attrs: Attrs = {}
): SVGNode[] {
  return node.strokeGeometry.flatMap(({ commandsBlob, windingRule }) => {
    const d = geometryBlobToSVGPath(commandsBlob)
    if (!d) {
      return []
    }
    const fill = {
      fill: strokeAttrs.stroke,
      'fill-opacity': strokeAttrs['stroke-opacity'],
      'fill-rule': windingRule === 'EVENODD' ? 'evenodd' : undefined
    }
    return [svg('path', { d, ...fill, stroke: 'none', ...attrs })]
  })
}

export function textStrokeElements(
  node: SceneNode,
  visibleStrokes: Stroke[],
  ctx: SVGExportContext
): SVGNode[] {
  if (node.strokeGeometry.length === 0) {
    return []
  }
  const strokeAttrs = svgStrokeAttrs(visibleStrokes, node, ctx)
  if (!strokeAttrs.stroke) {
    return []
  }
  const clippedToTextBox = visibleStrokes[0].align === 'INSIDE'
  if (!clippedToTextBox) {
    return strokeGeometryElements(node, strokeAttrs)
  }
  const clipId = nextDefId(ctx, 'clip')
  ctx.defs.push(svg('clipPath', { id: clipId }, svg('path', { d: boxOutlinePath(node) })))
  return strokeGeometryElements(node, strokeAttrs, { 'clip-path': `url(#${clipId})` })
}
