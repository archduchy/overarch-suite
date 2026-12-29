import type { SceneNode, Stroke } from '@open-pencil/scene-graph'
import { outlineSVGPath } from '@open-pencil/scene-graph/paths'
import type { PolygonOutlineCommand } from '@open-pencil/scene-graph/polygon'
import { varyingStrokeOutline, widthNetwork } from '@open-pencil/scene-graph/stroke-widths'
import { regionSVGPaths } from '@open-pencil/scene-graph/vector-network'

import { strokeReach, type SVGExportContext } from './defs'
import { svg, type SVGNode } from './node'
import { strokeSideAttrs, type Attrs } from './strokes'

/**
 * A stroke that changes width along its path (`strokeVaries`), as SVG can draw it: its outline
 * filled with the stroke's paint. Inside or outside the layer's regions, they cut it.
 */
export function varyingStrokeElements(
  node: SceneNode,
  stroke: Stroke,
  strokeAttrs: Attrs,
  ctx: SVGExportContext
): SVGNode[] {
  if (!strokeAttrs.stroke) return []
  const { centred, sided } = varyingStrokeOutline(node, stroke)
  const element = (commands: PolygonOutlineCommand[], attrs: Attrs) =>
    commands.length === 0
      ? []
      : [
          svg('path', {
            d: outlineSVGPath(commands),
            fill: strokeAttrs.stroke,
            'fill-opacity': strokeAttrs['stroke-opacity'],
            ...attrs
          })
        ]
  const network = widthNetwork(node)
  if (sided.length === 0 || !network) return element(centred, {})
  const { regions } = network
  const outlines = regionSVGPaths(network).map((d, index) => ({
    d,
    windingRule: regions[index].windingRule
  }))
  const kept = strokeSideAttrs(node, stroke, outlines, strokeReach(stroke, node), ctx)
  return [...element(sided, kept), ...element(centred, {})]
}
