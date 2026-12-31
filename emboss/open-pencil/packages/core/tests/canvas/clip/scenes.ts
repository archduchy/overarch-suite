import type { CanvasKit } from '@open-pencil/canvaskit'
import type { SkiaRenderer } from '@open-pencil/core/canvas'
import { renderNodesToImage } from '@open-pencil/core/io/formats/raster'
import { LayerStack, TileGrid, type StackLayer } from '@open-pencil/pixels'
import type { SceneGraph, SceneNode } from '@open-pencil/scene-graph'
import { withClipToBelow } from '@open-pencil/scene-graph/pictures'
import { expectDefined } from '@open-pencil/test-support/assert'
import { storeImageBytes } from '@open-pencil/test-support/scene'

export const WIDTH = 48
export const HEIGHT = 32

type Blend = NonNullable<StackLayer['blend']>

/** A layer to draw both on the canvas and with the pixel engine's `LayerStack`. */
export interface Layer {
  /** Straight RGBA, `WIDTH` × `HEIGHT`, or the layers of a group. */
  content: Uint8Array | Layer[]
  opacity?: number
  blend?: Blend
  hidden?: boolean
  clipped?: boolean
}

export const solid = (r: number, g: number, b: number, opacity = 1) => ({
  type: 'SOLID' as const,
  color: { r, g, b, a: 1 },
  opacity,
  visible: true
})

/** Numbers from 0 to 1 that are the same on every run. */
export function numbersFrom(seed: number): () => number {
  let state = seed
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0
    return state / 2 ** 32
  }
}

/**
 * Every pixel another color; its alpha as well, or, when `opaque`, full. The canvas keeps pictures
 * multiplied by their alpha in 8 bits; these colors and alphas come out of that whole, so what
 * differs afterwards is how the layers were mixed.
 */
export function picture(next: () => number, opaque = false): Uint8Array {
  const alphas = [0, 51, 102, 153, 204, 255]
  const out = new Uint8Array(WIDTH * HEIGHT * 4)
  for (let at = 0; at < out.length; at += 4) {
    for (let c = 0; c < 3; c++) out[at + c] = Math.floor(next() * 52) * 5
    out[at + 3] = opaque ? 255 : alphas[Math.floor(next() * alphas.length)]
  }
  return out
}

export function encodePicture(
  ck: CanvasKit,
  pixels: Uint8Array,
  width = WIDTH,
  height = HEIGHT
): Uint8Array {
  const image = expectDefined(
    ck.MakeImage(
      {
        width,
        height,
        alphaType: ck.AlphaType.Unpremul,
        colorType: ck.ColorType.RGBA_8888,
        colorSpace: ck.ColorSpace.SRGB
      },
      pixels,
      width * 4
    )
  )
  try {
    return expectDefined(image.encodeToBytes())
  } finally {
    image.delete()
  }
}

/** The bytes of a PNG as straight RGBA. */
export function pixelsOf(ck: CanvasKit, png: Uint8Array) {
  const image = expectDefined(ck.MakeImageFromEncoded(png))
  try {
    const width = image.width()
    const height = image.height()
    const pixels = image.readPixels(0, 0, {
      width,
      height,
      alphaType: ck.AlphaType.Unpremul,
      colorType: ck.ColorType.RGBA_8888,
      colorSpace: ck.ColorSpace.SRGB
    })
    if (!(pixels instanceof Uint8Array)) throw new Error('The picture could not be read')
    return { width, height, pixels }
  } finally {
    image.delete()
  }
}

/** Clips a layer to the one below, as the editor's command does. */
export function clip(graph: SceneGraph, node: SceneNode, isClipped = true): SceneNode {
  graph.updateNode(node.id, { pluginData: withClipToBelow(node, isClipped) })
  return expectDefined(graph.getNode(node.id))
}

/** Puts the layers into `parentId`, the lowest first. */
export function addLayers(
  ck: CanvasKit,
  graph: SceneGraph,
  parentId: string,
  layers: readonly Layer[]
): SceneNode[] {
  return layers.map(({ content, opacity = 1, blend = 'NORMAL', hidden, clipped }) => {
    const box = { width: WIDTH, height: HEIGHT, opacity, blendMode: blend, visible: !hidden }
    const isGroup = Array.isArray(content)
    const node = isGroup
      ? graph.createNode('GROUP', parentId, box)
      : graph.createNode('RECTANGLE', parentId, {
          ...box,
          fills: [
            {
              type: 'IMAGE',
              color: { r: 0, g: 0, b: 0, a: 1 },
              opacity: 1,
              visible: true,
              imageHash: storeImageBytes(graph, encodePicture(ck, content)),
              imageScaleMode: 'FILL'
            }
          ]
        })
    if (isGroup) addLayers(ck, graph, node.id, content)
    return clipped ? clip(graph, node) : node
  })
}

const asStack = (layers: readonly Layer[]): StackLayer[] =>
  layers.map(({ content, ...rest }) => ({
    ...rest,
    content: Array.isArray(content) ? asStack(content) : TileGrid.fromRgba(content, WIDTH, HEIGHT)
  }))

/** What the pixel engine makes of the layers. */
export const measured = (layers: readonly Layer[]): Uint8ClampedArray =>
  new LayerStack(WIDTH, HEIGHT, asStack(layers)).picture().toRgba()

/** What the canvas draws of `nodeIds`, 1 pixel for each unit. */
export function drawn(ck: CanvasKit, renderer: SkiaRenderer, graph: SceneGraph, nodeIds: string[]) {
  const page = graph.getPages()[0].id
  const png = expectDefined(
    renderNodesToImage(ck, renderer, graph, page, nodeIds, {
      scale: 1,
      format: 'PNG',
      trimTransparent: false
    })
  )
  return pixelsOf(ck, png)
}

/**
 * The largest difference between two pictures as the screen holds them: each color multiplied by
 * its alpha in 8 bits, since the color of an almost clear pixel can't be seen or kept.
 */
export function largestDifference(
  a: ArrayLike<number>,
  b: ArrayLike<number>
): { most: number; at: number } {
  if (a.length !== b.length) throw new Error(`${a.length} and ${b.length} bytes`)
  let most = 0
  let at = -1
  for (let i = 0; i < a.length; i++) {
    const alpha = (i | 3) === i ? null : i | 3
    const seen = (from: ArrayLike<number>) =>
      alpha === null ? from[i] : Math.round((from[i] * from[alpha]) / 255)
    const by = Math.abs(seen(a) - seen(b))
    if (by > most) [most, at] = [by, i]
  }
  return { most, at }
}
