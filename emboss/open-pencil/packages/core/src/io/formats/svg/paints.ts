import type { Fill, SceneNode } from '@open-pencil/scene-graph'
import { meshOfPaint } from '@open-pencil/scene-graph/mesh'
import { isDrawnPaint, stillFrameImages } from '@open-pencil/scene-graph/paints'

import type { SVGExportContext } from './defs'

/** What becomes of a paint the canvas draws and SVG has no paint for; null for one SVG draws. */
function paintChange(
  node: SceneNode,
  paint: Fill,
  stills: ReadonlySet<string>,
  ctx: SVGExportContext
): { feature: string; change: string } | null {
  switch (paint.type) {
    case 'GRADIENT_ANGULAR':
    case 'GRADIENT_DIAMOND':
      return {
        feature: `${paint.type === 'GRADIENT_ANGULAR' ? 'angular' : 'diamond'} gradient`,
        change: 'it was drawn as a radial gradient, which looks different.'
      }
    case 'PATTERN':
    case 'NOISE':
      return { feature: `${paint.type.toLowerCase()} fill`, change: 'it was left out.' }
    case 'IMAGE': {
      if (!paint.imageHash || !stills.has(paint.imageHash)) return null
      return {
        feature: meshOfPaint(node, paint) ? 'mesh gradient' : 'shader paint',
        change: ctx.graph.images.has(paint.imageHash)
          ? 'it is a picture of fixed size in the SVG, not lines or gradients.'
          : 'it was left out, as its picture is not drawn yet; open the document or render the layer again first.'
      }
    }
    default:
      return null
  }
}

/** Tells `ctx.onWarning` of each paint of a layer that the SVG leaves out or draws otherwise. */
export function reportPaintChanges(node: SceneNode, ctx: SVGExportContext): void {
  if (!ctx.onWarning) return
  const paints: Fill[] = [
    ...node.fills,
    ...node.strokes,
    ...(node.type === 'TEXT' ? node.styleRuns.flatMap(({ style }) => style.fills ?? []) : []),
    ...(node.vectorNetwork?.regions.flatMap(({ fills }) => fills ?? []) ?? [])
  ]
  const stills = stillFrameImages(node)
  const told = new Set<string>()
  for (const paint of paints) {
    const changed = isDrawnPaint(paint) ? paintChange(node, paint, stills, ctx) : null
    if (!changed || told.has(changed.feature)) continue
    told.add(changed.feature)
    ctx.onWarning({
      code: 'unsupported-feature',
      feature: changed.feature,
      nodeId: node.id,
      nodeName: node.name,
      message: `SVG has no ${changed.feature} for "${node.name}" (${node.id}): ${changed.change}`
    })
  }
}
