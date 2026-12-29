import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test'

import type { CanvasKit } from '@open-pencil/canvaskit'
import { SkiaRenderer } from '@open-pencil/core/canvas'
import { getCanvasKit } from '@open-pencil/core/canvaskit'
import { SceneGraph, type Fill } from '@open-pencil/scene-graph'
import { withImage, withVideo } from '@open-pencil/scene-graph/media'
import { expectDefined } from '@open-pencil/test-support/assert'
import { ANIMATED_GIF, STILL_GIF, videoClip } from '@open-pencil/test-support/media'

import {
  mediaUnder,
  presentedLayersAt,
  waitsForClick,
  type PresentedSurface
} from '#vue/canvas/surface/media/page'
import { createMediaPlayer } from '#vue/canvas/surface/media/player'

const EMPTY: Fill = { type: 'SOLID', color: { r: 0, g: 0, b: 0, a: 0 }, opacity: 1, visible: true }

/** The pixels a GIF's frame comes as, which a runtime without a canvas has no class for. */
class Pixels {
  constructor(
    readonly data: Uint8ClampedArray,
    readonly width: number,
    readonly height: number
  ) {}
}

const frames = new Map<number, FrameRequestCallback>()
let nextRequest = 1
const originals = {
  ImageData: globalThis.ImageData,
  requestAnimationFrame: globalThis.requestAnimationFrame,
  cancelAnimationFrame: globalThis.cancelAnimationFrame
}
let ck: CanvasKit
const renderers: SkiaRenderer[] = []

beforeAll(async () => {
  ck = await getCanvasKit()
  Object.assign(globalThis, {
    ImageData: Pixels,
    requestAnimationFrame: (callback: FrameRequestCallback) => {
      frames.set(nextRequest, callback)
      return nextRequest++
    },
    cancelAnimationFrame: (id: number) => void frames.delete(id)
  })
})
afterEach(() => {
  frames.clear()
  for (const renderer of renderers.splice(0)) renderer.destroy()
})
afterAll(() => void Object.assign(globalThis, originals))

/** Runs what waits for the next frame, at `now`. */
function draw(now: number) {
  const due = [...frames.values()]
  frames.clear()
  for (const callback of due) callback(now)
}

/** A renderer that keeps the first pixel of each frame it is given in place of uploading it. */
function canvas() {
  const renderer = new SkiaRenderer(ck, expectDefined(ck.MakeSurface(1, 1)))
  renderers.push(renderer)
  const pixels = new Map<string, number[]>()
  const { live } = renderer.images
  renderer.setLiveImage = (hash, source, nodeIds) => {
    pixels.delete(hash)
    live.delete(hash)
    if (!(source instanceof Pixels)) return false
    const { surface } = renderer
    pixels.set(hash, [...source.data.subarray(0, 3)])
    live.set(hash, { surface, image: surface.makeImageSnapshot(), nodeIds: new Set(nodeIds) })
    return true
  }
  return { renderer, live, pixels }
}

function scene(...gifs: Uint8Array[]) {
  const graph = new SceneGraph()
  const page = graph.getPages()[0].id
  gifs.forEach((bytes, index) => graph.images.set(`gif-${index}`, bytes))
  const layer = (fill: Fill, parent = page) =>
    graph.createNode('RECTANGLE', parent, { width: 10, height: 10, fills: [fill] })
  const gif = (index = 0, parent = page) =>
    layer(withImage(EMPTY, `gif-${index}`, gifs[index]), parent)
  return { graph, page, layer, gif }
}

function player(graph: SceneGraph, target: ReturnType<typeof canvas> | null, autoplays = true) {
  let current = target
  let dirty = 0
  return {
    ...createMediaPlayer({
      graph: () => graph,
      getRenderer: () => current?.renderer ?? null,
      markDirty: () => dirty++,
      autoplays: () => autoplays
    }),
    attach: (next: ReturnType<typeof canvas>) => (current = next),
    drawn: () => dirty
  }
}

const RED = [255, 0, 0]
const BLUE = [0, 0, 255]

describe('playing GIFs', () => {
  test('each frame shows for its own time, round and round', () => {
    const { graph, page, gif } = scene(ANIMATED_GIF)
    const node = gif()
    const target = canvas()
    const { play } = player(graph, target)
    play([{ id: page }])
    draw(0)
    expect(target.pixels.get('gif-0')).toEqual(RED)
    expect(target.live.get('gif-0')?.nodeIds).toEqual(new Set([node.id]))
    draw(50)
    expect(target.pixels.get('gif-0')).toEqual(RED)
    draw(100)
    expect(target.pixels.get('gif-0')).toEqual(BLUE)
    draw(200)
    expect(target.pixels.get('gif-0')).toEqual(RED)
    draw(300)
    expect(target.pixels.get('gif-0')).toEqual(BLUE)
  })

  test('one that plays once stops at its last frame', () => {
    // Without the block that asks for it to repeat, which follows the 19 bytes of header and colors.
    const once = Uint8Array.from([...ANIMATED_GIF.subarray(0, 19), ...ANIMATED_GIF.subarray(38)])
    const { graph, page, gif } = scene(once)
    gif()
    const target = canvas()
    const { play } = player(graph, target)
    play([{ id: page }])
    for (const now of [0, 100, 200, 300]) draw(now)
    expect(target.pixels.get('gif-0')).toEqual(BLUE)
    expect(frames.size).toBe(0)
  })

  test('layers with the same GIF share one player, and a still GIF has none', () => {
    const { graph, page, gif } = scene(ANIMATED_GIF, STILL_GIF)
    const ids = [gif().id, gif().id]
    gif(1)
    const target = canvas()
    const { play } = player(graph, target)
    play([{ id: page }])
    draw(0)
    expect([...target.live.keys()]).toEqual(['gif-0'])
    expect(target.live.get('gif-0')?.nodeIds).toEqual(new Set(ids))
  })

  test('stopping shows the still frame again and asks for no more frames', () => {
    const { graph, page, gif } = scene(ANIMATED_GIF)
    gif()
    const target = canvas()
    const { play, stop } = player(graph, target)
    play([{ id: page }])
    draw(0)
    stop()
    expect(target.live.size).toBe(0)
    expect(frames.size).toBe(0)
  })

  test('what leaves the screen stops, and what stays plays on without a break', () => {
    const { graph, page, gif } = scene(ANIMATED_GIF, Uint8Array.from([...ANIMATED_GIF, 0]))
    const first = graph.createNode('FRAME', page, { width: 20, height: 20 })
    const second = graph.createNode('FRAME', page, { width: 20, height: 20 })
    gif(0, first.id)
    gif(0, second.id)
    gif(1, first.id)
    const target = canvas()
    const { play } = player(graph, target)
    play([{ id: first.id }])
    draw(0)
    draw(100)
    play([{ id: second.id }])
    draw(150)
    expect([...target.live.keys()]).toEqual(['gif-0'])
    expect(target.pixels.get('gif-0')).toEqual(BLUE)
  })

  test('playing waits for a canvas that is not ready yet', () => {
    const { graph, page, gif } = scene(ANIMATED_GIF)
    gif()
    const media = player(graph, null)
    media.play([{ id: page }])
    draw(0)
    const target = canvas()
    media.attach(target)
    draw(16)
    expect(target.pixels.get('gif-0')).toEqual(RED)
  })

  test('a canvas with a new surface gets the frame it lost', () => {
    const { graph, page, gif } = scene(ANIMATED_GIF)
    gif()
    const target = canvas()
    const { play } = player(graph, target)
    play([{ id: page }])
    draw(0)
    draw(100)
    target.renderer.surface = expectDefined(ck.MakeSurface(1, 1))
    draw(110)
    expect(target.pixels.get('gif-0')).toEqual(BLUE)
    expect(target.live.get('gif-0')?.surface).toBe(target.renderer.surface)
  })

  test('nothing starts by itself with motion reduced', () => {
    const { graph, page, gif } = scene(ANIMATED_GIF)
    gif()
    const target = canvas()
    const { play } = player(graph, target, false)
    play([{ id: page }])
    draw(0)
    expect(target.live.size).toBe(0)
    expect(frames.size).toBe(0)
  })
})

describe('what plays', () => {
  test('a root is read from its own graph, and hidden layers are left out', () => {
    const { graph, page, gif } = scene(ANIMATED_GIF)
    const node = gif()
    expect([...mediaUnder(new SceneGraph(), [{ id: page, graph }]).keys()]).toEqual(['gif-0'])
    graph.updateNode(node.id, { visible: false })
    expect(mediaUnder(graph, [{ id: page }]).size).toBe(0)
  })

  test('layers that share a clip repeat when either does, and are silent only together', () => {
    const { graph, page, layer } = scene()
    graph.images.set('clip', videoClip('one'))
    const fill = withVideo(EMPTY, 'clip', 'poster')
    layer({ ...fill, videoPlayback: { autoplay: false, loop: false, muted: true } })
    layer({ ...fill, videoPlayback: { autoplay: false, loop: true, muted: false } })
    expect(mediaUnder(graph, [{ id: page }]).get('clip')).toMatchObject({
      kind: 'video',
      playback: { autoplay: false, loop: true, muted: false }
    })
  })
})

describe('a click on a prototype', () => {
  test('finds the video that waits for it, scrolled and on an overlay as well', () => {
    const { graph, page } = scene()
    graph.images.set('clip', videoClip('one'))
    const waiting: Fill = {
      ...withVideo(EMPTY, 'clip', 'poster'),
      videoPlayback: { autoplay: false }
    }
    const frame = (x: number) =>
      graph.createNode('FRAME', page, { x, y: 50, width: 100, height: 100 })
    const video = (parent: string, y: number) =>
      graph.createNode('RECTANGLE', parent, { x: 10, y, width: 20, height: 20, fills: [waiting] })
    const screen = frame(300)
    const overlay = frame(600)
    const scrolled = video(screen.id, 80)
    const over = video(overlay.id, 0)
    const surfaces: PresentedSurface[] = [
      {
        id: screen.id,
        graph,
        at: { x: 0, y: 0 },
        layers: new Map([[scrolled.id, { x: 0, y: -60 }]])
      },
      { id: overlay.id, graph, at: { x: 0, y: 25 }, layers: new Map() }
    ]
    const at = (x: number, y: number) =>
      presentedLayersAt(surfaces, { x, y }, (node) => waitsForClick(node, false)).map(
        ({ id }) => id
      )
    expect(at(15, 22)).toEqual([scrolled.id])
    expect(at(15, 35)).toEqual([over.id, scrolled.id])
    expect(at(15, 90)).toEqual([])
  })
})
