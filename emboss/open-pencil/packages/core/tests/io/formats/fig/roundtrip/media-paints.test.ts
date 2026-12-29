import { beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'

import { unzipSync } from 'fflate'

import { exportFigFile, parseFigFile } from '@open-pencil/core/io/formats/fig'
import { parseFigBuffer } from '@open-pencil/fig'
import { initCodec, type NodeChange } from '@open-pencil/kiwi/fig/codec'
import { SceneGraph, type Fill, type SceneNode } from '@open-pencil/scene-graph'
import { computeImageHash } from '@open-pencil/scene-graph/images'
import { setLayerOverride } from '@open-pencil/scene-graph/instances'
import { withImage, withVideo } from '@open-pencil/scene-graph/media'
import { createSharedStyle, sharedStyleDetachPatch } from '@open-pencil/scene-graph/shared-styles'
import { expectDefined } from '@open-pencil/test-support/assert'
import { collectAllNodes } from '@open-pencil/test-support/fig/traversal'
import { ANIMATED_GIF, videoClip } from '@open-pencil/test-support/media'

setDefaultTimeout(60_000)
beforeAll(initCodec)

const PAINT: Fill = {
  type: 'SOLID',
  color: { r: 0, g: 0, b: 0, a: 1 },
  opacity: 1,
  visible: true
}
const CLIP = videoClip('one')
const CLIP_HASH = computeImageHash(CLIP)
const POSTER = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3])
const POSTER_HASH = computeImageHash(POSTER)

function graphWith(fills: Fill[], images: Uint8Array[]): SceneGraph {
  const graph = new SceneGraph()
  for (const bytes of images) graph.images.set(computeImageHash(bytes), bytes)
  graph.createNode('RECTANGLE', graph.getPages()[0].id, {
    name: 'Media',
    width: 160,
    height: 90,
    fills
  })
  return graph
}

function mediaNode(graph: SceneGraph): SceneNode {
  return expectDefined(
    collectAllNodes(graph).find((node) => node.name === 'Media'),
    'media layer'
  )
}

function mediaRecord(bytes: Uint8Array): NodeChange {
  return expectDefined(
    parseFigBuffer(bytes.slice().buffer).nodeChanges.find((change) => change.name === 'Media'),
    'media record'
  )
}

function open(bytes: Uint8Array): Promise<SceneGraph> {
  return parseFigFile(bytes.slice().buffer, { populate: 'first-page' })
}

const video = withVideo(PAINT, CLIP_HASH, POSTER_HASH)

describe('roundtrip: videos and animated GIFs', () => {
  test('a clip is saved among the videos and opens with the same bytes', async () => {
    const saved = await exportFigFile(graphWith([video], [CLIP, POSTER]))
    const names = Object.keys(unzipSync(saved))

    expect(names).toContain(`videos/${CLIP_HASH}`)
    expect(names).toContain(`images/${POSTER_HASH}`)
    expect(names).not.toContain(`images/${CLIP_HASH}`)
    const reread = await open(saved)
    expect(reread.images.get(CLIP_HASH)).toEqual(CLIP)
    expect(mediaNode(reread).fills[0]).toMatchObject({
      type: 'VIDEO',
      videoHash: CLIP_HASH,
      imageHash: POSTER_HASH
    })
  })

  test('playback settings are the layer’s, and read back on its video', async () => {
    const quiet = { ...video, videoPlayback: { autoplay: false, loop: false, muted: false } }
    const saved = await exportFigFile(graphWith([PAINT, quiet], [CLIP, POSTER]))

    expect(mediaRecord(saved).videoPlayback).toEqual({
      autoplay: false,
      mediaLoop: false,
      muted: false
    })
    const node = mediaNode(await open(saved))
    expect(node.fills[1].videoPlayback).toEqual({ autoplay: false, loop: false, muted: false })
    expect(node.fills[0].videoPlayback).toBeUndefined()
    expect(node.timeline).toBeNull()
  })

  test('a clip’s place on a timeline keeps its 64-bit times', async () => {
    const videoTimeline = { startTimeMs: 0, timelineOffsetUs: 5_000_000_000, volume: 0.5 }
    const saved = await exportFigFile(graphWith([{ ...video, videoTimeline }], [CLIP, POSTER]))

    expect(mediaNode(await open(saved)).fills[0].videoTimeline).toEqual(videoTimeline)
  })

  test('a video added to an opened file is saved into its archive once', async () => {
    const opened = await open(await exportFigFile(graphWith([PAINT], [])))
    opened.images.set(CLIP_HASH, CLIP)
    opened.images.set(POSTER_HASH, POSTER)
    opened.updateNode(mediaNode(opened).id, { fills: [video] })

    const saved = await exportFigFile(opened)
    const again = await open(saved)
    again.updateNode(mediaNode(again).id, { x: 40 })
    const resaved = await exportFigFile(again)

    expect(unzipSync(saved)[`videos/${CLIP_HASH}`]).toEqual(new Uint8Array(CLIP))
    expect(unzipSync(resaved)[`videos/${CLIP_HASH}`]).toEqual(new Uint8Array(CLIP))
    expect(mediaRecord(resaved).videoPlayback).toEqual({
      autoplay: true,
      mediaLoop: true,
      muted: true
    })
  })

  test('changing one playback setting of an opened file is saved', async () => {
    const opened = await open(await exportFigFile(graphWith([video], [CLIP, POSTER])))
    const node = mediaNode(opened)
    const [fill] = node.fills
    opened.updateNode(node.id, {
      fills: [{ ...fill, videoPlayback: { ...fill.videoPlayback, loop: false } }]
    })

    const reread = mediaNode(await open(await exportFigFile(opened)))
    expect(reread.fills[0].videoPlayback).toEqual({ autoplay: true, loop: false, muted: true })
  })

  test('a layer whose video was replaced by a colour keeps no playback', async () => {
    const opened = await open(await exportFigFile(graphWith([video], [CLIP, POSTER])))
    opened.updateNode(mediaNode(opened).id, { fills: [PAINT] })

    const saved = await exportFigFile(opened)
    expect(mediaRecord(saved).videoPlayback).toBeUndefined()
    expect(mediaNode(await open(saved)).timeline).toBeNull()
  })

  test('a layer leaving a style keeps how its video plays', async () => {
    const graph = graphWith([], [CLIP, POSTER])
    const quiet = { ...video, videoPlayback: { autoplay: false, loop: false, muted: false } }
    const style = createSharedStyle(graph, 'FILL', { name: 'Clip', fills: [video] })
    const fillStyleId = expectDefined(style.source.id, 'style id')
    graph.updateNode(mediaNode(graph).id, { fills: [quiet], fillStyleId })
    const opened = await open(await exportFigFile(graph))
    expect(mediaNode(opened).fillStyleId).not.toBeNull()
    opened.updateNode(mediaNode(opened).id, sharedStyleDetachPatch('fill'))

    const detached = mediaNode(await open(await exportFigFile(opened)))
    expect(detached.fillStyleId).toBeNull()
    expect(detached.fills).toMatchObject([quiet])
  })

  test('an instance keeps how it plays a video apart from its component', async () => {
    const graph = graphWith([], [CLIP, POSTER])
    const page = graph.getPages()[0].id
    const component = graph.createNode('COMPONENT', page, { name: 'Player' })
    graph.createNode('RECTANGLE', component.id, { name: 'Screen', fills: [video] })
    const instance = expectDefined(graph.createInstance(component.id, page), 'instance')
    const [screen] = graph.getChildren(instance.id)
    const quiet = { ...video, videoPlayback: { autoplay: false, loop: false, muted: false } }
    graph.updateNode(screen.id, { fills: [quiet] })
    setLayerOverride(graph, screen, 'fills')

    const reread = await open(await exportFigFile(graph))
    const screens = collectAllNodes(reread).filter((node) => node.name === 'Screen')
    expect(screens.map((node) => node.fills[0].videoPlayback)).toEqual([
      video.videoPlayback,
      quiet.videoPlayback
    ])
  })

  test('a clip no layer uses any more is left out of a new file', async () => {
    const saved = await exportFigFile(graphWith([PAINT], [CLIP]))
    expect(Object.keys(unzipSync(saved)).filter((name) => name.includes(CLIP_HASH))).toEqual([])
  })

  test('an animated GIF keeps its bytes, its still frame and the frame shown', async () => {
    const gif = computeImageHash(ANIMATED_GIF)
    const fill = {
      ...withImage(PAINT, gif, ANIMATED_GIF),
      imageHash: POSTER_HASH,
      animationFrame: 1
    }
    const reread = await open(await exportFigFile(graphWith([fill], [ANIMATED_GIF, POSTER])))

    expect(mediaNode(reread).fills[0]).toMatchObject({
      type: 'IMAGE',
      imageHash: POSTER_HASH,
      animatedImageHash: gif,
      animationFrame: 1
    })
    expect(reread.images.get(gif)).toEqual(ANIMATED_GIF)
  })
})
