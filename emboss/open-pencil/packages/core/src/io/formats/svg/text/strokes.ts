import type { SceneNode, Stroke } from '@open-pencil/scene-graph'

import {
  nextDefId,
  strokeReach,
  svgStrokeAttrs,
  type SVGExportContext
} from '#core/io/formats/svg/defs'
import { svgElement, svg, type SVGNode } from '#core/io/formats/svg/node'
import { round } from '#core/io/formats/svg/paths'
import { textStrokeElements } from '#core/io/formats/svg/strokes'

import { renderTextNode } from './export'

/** The text's letters with one paint for all of them, whatever fills its ranges set. */
function letters(node: SceneNode, fill: string, ctx: SVGExportContext): SVGNode {
  const styleRuns = node.styleRuns.map((run) => {
    const { fills: _, ...style } = run.style
    return { ...run, style }
  })
  return renderTextNode({ ...node, styleRuns }, fill, ctx)
}

/**
 * A text's stroke as SVG: the outlines saved for it, or its letters stroked by the viewer, which
 * has the font, on the side the stroke's alignment takes, as the canvas draws them.
 */
export function strokedTextElements(
  node: SceneNode,
  visibleStrokes: Stroke[],
  ctx: SVGExportContext
): SVGNode[] {
  if (node.strokeGeometry.length > 0) return textStrokeElements(node, visibleStrokes, ctx)
  const attrs = svgStrokeAttrs(visibleStrokes, node, ctx)
  if (!attrs.stroke) return []
  const [stroke] = visibleStrokes
  const text = letters(node, 'none', ctx)
  if (stroke.align === 'CENTER') return [svgElement('g', attrs, [text])]

  // One side of a stroke of twice the weight: what a mask of the letters keeps, or cuts away.
  const inside = stroke.align === 'INSIDE'
  const margin = strokeReach(stroke, node) + node.fontSize
  const region = {
    x: round(-margin),
    y: round(-margin),
    width: round(node.width + margin * 2),
    height: round(node.height + margin * 2)
  }
  const id = nextDefId(ctx, 'mask')
  ctx.defs.push(
    svgElement('mask', { id, maskUnits: 'userSpaceOnUse', ...region }, [
      ...(inside ? [] : [svg('rect', { ...region, fill: '#fff' })]),
      letters(node, inside ? '#fff' : '#000', ctx)
    ])
  )
  const drawn = { ...attrs, 'stroke-width': round(stroke.weight * 2), mask: `url(#${id})` }
  return [svgElement('g', drawn, [text])]
}
