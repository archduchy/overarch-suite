import { describe, expect, test } from 'bun:test'

import {
  isAnimatedGIF,
  isVideoClip,
  mediaSourceOf,
  videoMimeType,
  videoPlaybackOf,
  withImage,
  withVideo
} from '#scene-graph/media'

import type { Fill } from '@open-pencil/scene-graph'
import { ANIMATED_GIF, STILL_GIF, videoClip } from '@open-pencil/test-support/media'

const PAINT: Fill = {
  type: 'SOLID',
  color: { r: 0, g: 0, b: 0, a: 1 },
  opacity: 1,
  visible: true
}
const isoFile = (brand: string) => new TextEncoder().encode(`\0\0\0\x18ftyp${brand}`)

describe('telling media by their bytes', () => {
  test('knows the containers a browser plays', () => {
    expect(videoMimeType(isoFile('isom'))).toBe('video/mp4')
    expect(videoMimeType(isoFile('qt  '))).toBe('video/quicktime')
    expect(videoMimeType(new Uint8Array([0x1a, 0x45, 0xdf, 0xa3]))).toBe('video/webm')
  })

  test('takes AVIF and HEIC, which share the MP4 container, for images', () => {
    for (const brand of ['avif', 'avis', 'heic', 'mif1']) {
      expect(isVideoClip(isoFile(brand))).toBe(false)
    }
    expect(isVideoClip(new Uint8Array())).toBe(false)
  })

  test('only a GIF of several frames is animated', () => {
    expect(isAnimatedGIF(ANIMATED_GIF)).toBe(true)
    expect(isAnimatedGIF(STILL_GIF)).toBe(false)
    expect(isAnimatedGIF(ANIMATED_GIF.slice(0, 65))).toBe(false)
    expect(isAnimatedGIF(videoClip(''))).toBe(false)
  })
})

describe('what a paint plays', () => {
  const images = new Map([
    ['clip', videoClip('a')],
    ['gif', ANIMATED_GIF],
    ['still', STILL_GIF]
  ])

  test('a video plays its clip once the document holds it', () => {
    expect(mediaSourceOf(withVideo(PAINT, 'clip', 'poster'), images)).toEqual({
      kind: 'video',
      hash: 'clip'
    })
    expect(mediaSourceOf(withVideo(PAINT, 'missing', 'poster'), images)).toBeNull()
  })

  test('an image plays when it is an animated GIF, named as one or not', () => {
    const gif = withImage(PAINT, 'gif', ANIMATED_GIF)
    expect(gif.animatedImageHash).toBe('gif')
    expect(mediaSourceOf(gif, images)).toEqual({ kind: 'gif', hash: 'gif' })
    expect(mediaSourceOf({ type: 'IMAGE', imageHash: 'gif' }, images)?.kind).toBe('gif')
    expect(mediaSourceOf(withImage(PAINT, 'still', STILL_GIF), images)).toBeNull()
  })

  test('a painted picture stands still, and is not asked for its file', () => {
    const images = new Map<string, Uint8Array>()
    images.get = () => {
      throw new Error('Its file was asked for')
    }
    expect(mediaSourceOf({ type: 'IMAGE', imageHash: 'px-1' }, images)).toBeNull()
  })

  test('an image put in place of a video leaves nothing of the video', () => {
    const image = withImage(withVideo(PAINT, 'clip', 'poster'), 'still', STILL_GIF)
    expect(image).toEqual({ ...PAINT, type: 'IMAGE', imageHash: 'still', imageScaleMode: 'FILL' })
  })
})

describe('videoPlaybackOf', () => {
  test('plays by itself, over and over, without sound unless told otherwise', () => {
    expect(videoPlaybackOf({})).toEqual({
      autoplay: true,
      loop: true,
      muted: true,
      start: 0,
      end: null,
      rate: 1
    })
  })

  test('ignores a cut or speed that makes no sense', () => {
    expect(
      videoPlaybackOf({ videoPlayback: { startTimeMs: 2000, endTimeMs: 1000, playbackRate: -1 } })
    ).toMatchObject({ start: 2, end: null, rate: 1 })
  })
})
