import { round } from 'es-toolkit'
import { fromUint8Array } from 'js-base64'
import pixelmatch from 'pixelmatch'
import * as v from 'valibot'

import type { Size } from '@open-pencil/scene-graph/primitives'

import type { FigmaAPI } from '#core/figma-api'
import { graphOf } from '#core/figma-api/graph'
import { computeContentBounds, type RGBAImage } from '#core/io/formats/raster'
import { findPageId } from '#core/io/subgraph'
import { nodeComparisonInputSchema, toolNumber, defineTool, nodeNotFound } from '#core/tools/schema'
import { boundedRasterScale, rasterScaleInputs } from '#core/tools/vector/export'

import { layerAndPicture, layersThatDiffer, pictureInputs, type PictureArguments } from './picture'
import { DIFF_COLOR, type RenderedLayer } from './pixels'

async function renderNode(
  figma: FigmaAPI,
  id: string,
  scale: number
): Promise<RenderedLayer | { error: string }> {
  const pageId = findPageId(graphOf(figma), id)
  const bounds = computeContentBounds(graphOf(figma), [id])
  if (!pageId || !bounds) return { error: `Node "${id}" has no visible content` }
  const bytes = await figma.exportImage?.([id], { scale, format: 'PNG', pageId })
  const image = bytes ? figma.rasterCodec?.decode(bytes) : null
  if (!image) return { error: `Node "${id}" could not be rendered` }
  return { image, originX: bounds.minX, originY: bounds.minY }
}

/** Copy into a transparent canvas of the given size, so differently sized renders compare. */
function padImage(image: RGBAImage, width: number, height: number): Uint8Array {
  if (image.width === width && image.height === height) return image.data
  const data = new Uint8Array(width * height * 4)
  for (let y = 0; y < image.height; y++) {
    const row = image.data.subarray(y * image.width * 4, (y + 1) * image.width * 4)
    data.set(row, y * width * 4)
  }
  return data
}

function changedPixelBounds(output: Uint8Array, width: number, height: number) {
  let minX = width
  let minY = height
  let maxX = -1
  let maxY = -1
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const offset = (y * width + x) * 4
      if (
        output[offset] !== DIFF_COLOR[0] ||
        output[offset + 1] !== DIFF_COLOR[1] ||
        output[offset + 2] !== DIFF_COLOR[2]
      ) {
        continue
      }
      minX = Math.min(minX, x)
      minY = Math.min(minY, y)
      maxX = Math.max(maxX, x + 1)
      maxY = Math.max(maxY, y + 1)
    }
  }
  return maxX < 0 ? null : { minX, minY, maxX, maxY }
}

/** Marks where two images of one size differ. */
function compared(
  figma: FigmaAPI,
  before: Uint8Array,
  after: Uint8Array,
  size: Size,
  threshold: number
) {
  const { width, height } = size
  const data = new Uint8Array(width * height * 4)
  const changedPixels = pixelmatch(before, after, data, width, height, {
    threshold,
    diffColor: DIFF_COLOR
  })
  const png = figma.rasterCodec?.encodePNG({ width, height, data })
  if (!png) return { error: 'Visual diff image could not be encoded' }
  return {
    data,
    changedPixels,
    image: {
      mimeType: 'image/png',
      base64: fromUint8Array(png),
      byteLength: png.length,
      width,
      height
    }
  }
}

type PictureCall = PictureArguments & { threshold: number }

async function comparedWithPicture(figma: FigmaAPI, args: PictureCall) {
  const both = await layerAndPicture(figma, args, (id, scale) => renderNode(figma, id, scale))
  if ('error' in both) return both
  const { layer, picture, seeThrough, scale, node } = both
  const { width, height } = layer
  const made = compared(figma, layer.data, picture.data, layer, args.threshold)
  if ('error' in made) return made
  const totalPixels = width * height
  const solid = totalPixels - seeThrough
  const marked = changedPixelBounds(made.data, width, height)
  return {
    ...made.image,
    scale,
    changedPixels: made.changedPixels,
    totalPixels,
    changedRatio: solid > 0 ? round(made.changedPixels / solid, 4) : 0,
    changedBounds: marked && {
      x: round(marked.minX / scale, 2),
      y: round(marked.minY / scale, 2),
      width: round((marked.maxX - marked.minX) / scale, 2),
      height: round((marked.maxY - marked.minY) / scale, 2)
    },
    notCompared: round(seeThrough / totalPixels, 4),
    layers: layersThatDiffer(graphOf(figma), node, { width, height, data: made.data }, scale)
  }
}

export const diffVisual = defineTool({
  name: 'diff_pixels',
  description:
    'Pixel diff between two rendered nodes, or between a node and a picture such as a screenshot of the same screen in Roblox Studio. Returns a PNG with changed pixels in red over a faded copy of the source, the changed pixel ratio, and the changed region in source-node coordinates. Use it to confirm an edit only touched the intended area. With a picture, layers names what differs most, and see-through parts of the node, behind which the picture shows the game, are left out (notCompared is their share).',
  execution: { kind: 'async', mutation: 'none' },
  input: v.strictObject({
    from: nodeComparisonInputSchema.entries.from,
    to: v.optional(nodeComparisonInputSchema.entries.to),
    ...pictureInputs,
    ...rasterScaleInputs,
    threshold: v.optional(
      toolNumber(
        v.pipe(
          v.number(),
          v.minValue(0),
          v.maxValue(1),
          v.description('Per-pixel color tolerance from 0 to 1; smaller is stricter (default: 0.1)')
        )
      ),
      0.1
    ),
    path: v.optional(
      v.pipe(v.string(), v.description('Write the PNG here instead of returning it'))
    )
  }),
  execute: async (figma, args) => {
    if (!figma.exportImage || !figma.rasterCodec) {
      return { error: 'Visual diff is not available in this environment' }
    }
    const fromNode = graphOf(figma).getNode(args.from)
    if (!fromNode) return nodeNotFound(args.from)
    const { to, picture, picture_area: area, ...options } = args
    if ((to === undefined) === (picture === undefined))
      return { error: 'Pass to or picture, whichever to compare with' }
    if (picture !== undefined) return comparedWithPicture(figma, { ...options, picture, area })
    if (area) return { error: 'picture_area goes with picture' }
    if (to === undefined || !graphOf(figma).getNode(to)) return nodeNotFound(to ?? '')

    const fromBounds = computeContentBounds(graphOf(figma), [args.from])
    const toBounds = computeContentBounds(graphOf(figma), [to])
    if (!fromBounds || !toBounds) return { error: 'Both nodes need visible content to compare' }
    // One scale for both sides, so equal designs produce equal pixels.
    const scale = boundedRasterScale(
      Math.max(fromBounds.maxX - fromBounds.minX, toBounds.maxX - toBounds.minX),
      Math.max(fromBounds.maxY - fromBounds.minY, toBounds.maxY - toBounds.minY),
      args.scale,
      args.maxEdge
    )
    if (scale <= 0) return { error: 'Both nodes need visible content to compare' }

    const before = await renderNode(figma, args.from, scale)
    if ('error' in before) return before
    const after = await renderNode(figma, to, scale)
    if ('error' in after) return after

    const width = Math.max(before.image.width, after.image.width)
    const height = Math.max(before.image.height, after.image.height)
    const made = compared(
      figma,
      padImage(before.image, width, height),
      padImage(after.image, width, height),
      { width, height },
      args.threshold
    )
    if ('error' in made) return made
    const { changedPixels } = made
    const pixels = changedPixelBounds(made.data, width, height)
    const origin = graphOf(figma).getAbsolutePosition(args.from)
    const totalPixels = width * height
    return {
      ...made.image,
      scale,
      changedPixels,
      totalPixels,
      changedRatio: totalPixels > 0 ? round(changedPixels / totalPixels, 4) : 0,
      changedBounds: pixels
        ? {
            x: round(before.originX - origin.x + pixels.minX / scale, 2),
            y: round(before.originY - origin.y + pixels.minY / scale, 2),
            width: round((pixels.maxX - pixels.minX) / scale, 2),
            height: round((pixels.maxY - pixels.minY) / scale, 2)
          }
        : null,
      sizeChanged:
        before.image.width !== after.image.width || before.image.height !== after.image.height
    }
  }
})
