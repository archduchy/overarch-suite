import { compact, omit } from 'es-toolkit'

import type { SceneNode } from '@open-pencil/scene-graph'
import { CSS_BLEND_MODE } from '@open-pencil/scene-graph/css'
import type { Mat3 } from '@open-pencil/scene-graph/matrix'

import { clipBase } from '#core/canvas/clip/run'
import { subtreeRenderBounds } from '#core/geometry/render-bounds'

import { defRegion, nextDefId, type SVGExportContext } from './defs'
import { svg, svgElement, type SVGNode } from './node'
import { round } from './paths'

export type RenderSVGChild = (node: SceneNode, ctx: SVGExportContext) => SVGNode | null

/** The same element without ids, so a second copy of it takes none a first one has. */
function withoutIds(node: SVGNode): SVGNode {
  return {
    ...node,
    attrs: omit(node.attrs, ['id']),
    children: node.children.map((child) => (typeof child === 'string' ? child : withoutIds(child)))
  }
}

/** What lies behind the base, such as its shadow, without the base. */
function renderBehind(
  behind: SceneNode | null,
  ctx: SVGExportContext,
  renderNode: RenderSVGChild
): SVGNode | null {
  if (!behind) return null
  ctx.behindId = behind.id
  try {
    return renderNode({ ...behind, opacity: 1, blendMode: 'NORMAL' }, ctx)
  } finally {
    ctx.behindId = undefined
  }
}

/**
 * A layer and those clipped to it as one group, as the canvas draws them (`drawClipRun`): the
 * clipped ones lie on the layer with its transparency taken out, all of it is held to what the
 * layer covers, and the layer's blend mode and opacity count for the whole. `toDrawing` maps the
 * layer's own axes to those of the element.
 */
export function renderClipRun(
  base: SceneNode,
  clipped: readonly SceneNode[],
  toDrawing: Mat3,
  ctx: SVGExportContext,
  renderNode: RenderSVGChild
): SVGNode | null {
  if (!base.visible) return null
  const { behind, body } = clipBase(base)
  const under = renderBehind(behind, ctx, renderNode)
  const shape = renderNode({ ...body, opacity: 1, blendMode: 'NORMAL' }, ctx)
  const over = compact(clipped.map((node) => renderNode(node, ctx)))

  const parts = compact([under])
  if (shape && over.length === 0) parts.push(shape)
  if (shape && over.length > 0) {
    const bounds = subtreeRenderBounds(ctx.graph, body, toDrawing, { reach: 'drawn' })
    const region = bounds ? defRegion(bounds) : {}
    const opaqueId = nextDefId(ctx, 'clipBase')
    const maskId = nextDefId(ctx, 'clipMask')
    ctx.defs.push(
      svg(
        'filter',
        {
          id: opaqueId,
          ...region,
          filterUnits: bounds ? 'userSpaceOnUse' : undefined,
          'color-interpolation-filters': 'sRGB'
        },
        svg('feColorMatrix', {
          type: 'matrix',
          values: '1 0 0 0 0 0 1 0 0 0 0 0 1 0 0 0 0 0 255 0'
        })
      ),
      svg(
        'mask',
        { id: maskId, style: 'mask-type:alpha', maskUnits: 'userSpaceOnUse', ...region },
        withoutIds(shape)
      )
    )
    parts.push(
      svgElement('g', { mask: `url(#${maskId})` }, [
        svg('g', { filter: `url(#${opaqueId})` }, shape),
        ...over
      ])
    )
  }
  if (parts.length === 0) return null

  const blend = base.blendMode === 'PASS_THROUGH' ? undefined : CSS_BLEND_MODE[base.blendMode]
  const attrs = {
    opacity: base.opacity < 1 ? round(base.opacity) : undefined,
    style: blend && blend !== 'normal' ? `mix-blend-mode: ${blend}` : undefined
  }
  const isPlain = attrs.opacity === undefined && attrs.style === undefined
  return isPlain && parts.length === 1 ? parts[0] : svgElement('g', attrs, parts)
}
