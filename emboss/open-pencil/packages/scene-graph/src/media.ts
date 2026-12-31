import { clamp } from 'es-toolkit/math'
import { omit } from 'es-toolkit/object'

import { isLazyImageName } from './lazy-images'
import type { Size } from './primitives'
import type { Fill, SceneNode, VideoPlayback } from './types'

/** The video types a dropped, pasted or picked file can be imported as a video fill from. */
export const IMPORTABLE_VIDEO_TYPES: ReadonlySet<string> = new Set([
  'video/mp4',
  'video/webm',
  'video/quicktime'
])

/** The largest video a fill takes, Figma's limit. */
export const MAX_VIDEO_BYTES = 100 * 1024 * 1024

/** The largest GIF a fill takes. Its frames are decoded one at a time, but its bytes stay open. */
export const MAX_ANIMATION_BYTES = 50 * 1024 * 1024

/** Whether a file is a video to import, by its name when its type is not given. */
export function isVideoFile(file: Pick<File, 'name' | 'type'>): boolean {
  return (
    IMPORTABLE_VIDEO_TYPES.has(file.type) || (!file.type && /\.(mp4|webm|mov)$/i.test(file.name))
  )
}

/** The brands an ISO media file names when it holds still or animated images, not a video. */
const IMAGE_BRANDS = /^(avif|avis|mif1|msf1|heic|heix|heim|heis|hevc|hevx)$/
/** The first box of an ISO or QuickTime file: `ftyp`, or in older QuickTime files its content. */
const ISO_BOXES = new Set(['ftyp', 'moov', 'mdat', 'wide'])

function ascii(data: Uint8Array, start: number, end: number): string {
  return new TextDecoder('latin1').decode(data.subarray(start, end))
}

/** The type of a video's bytes, read from its container, or null for anything else. */
export function videoMimeType(
  data: Uint8Array
): 'video/mp4' | 'video/webm' | 'video/quicktime' | null {
  if (data[0] === 0x1a && data[1] === 0x45 && data[2] === 0xdf && data[3] === 0xa3)
    return 'video/webm'
  const box = ascii(data, 4, 8)
  if (!ISO_BOXES.has(box)) return null
  if (box !== 'ftyp') return 'video/quicktime'
  const brand = ascii(data, 8, 12)
  if (IMAGE_BRANDS.test(brand)) return null
  return brand === 'qt  ' ? 'video/quicktime' : 'video/mp4'
}

/** Whether a document's stored bytes are a video's clip, which a `.fig` keeps in `videos/`. */
export function isVideoClip(data: Uint8Array): boolean {
  return videoMimeType(data) !== null
}

export function isGIF(data: Uint8Array): boolean {
  return data.byteLength > 13 && ascii(data, 0, 4) === 'GIF8'
}

/** The bytes a GIF's colour table takes, by the flags of the block that carries it. */
function colorTableBytes(flags: number): number {
  return flags & 0x80 ? 3 * 2 ** ((flags & 0x07) + 1) : 0
}

/** Where the data blocks starting at `at` end, each a length and that many bytes, 0 the last. */
function afterDataBlocks(data: Uint8Array, at: number): number {
  let end = at
  while (end < data.byteLength && data[end] !== 0) end += data[end] + 1
  return end + 1
}

function hasSecondFrame(data: Uint8Array): boolean {
  let frames = 0
  let at = 13 + colorTableBytes(data[10])
  while (at < data.byteLength) {
    if (data[at] === 0x21) at = afterDataBlocks(data, at + 2)
    else if (data[at] === 0x2c) {
      if (++frames === 2) return true
      // The frame's descriptor and colour table, then its code size and data.
      at = afterDataBlocks(data, at + 11 + colorTableBytes(data[at + 9] ?? 0))
    } else return false
  }
  return false
}

/** The space a GIF's first frame takes from its corner, which can be more than the GIF says. */
export function gifFrameSize(data: Uint8Array): Size | null {
  if (!isGIF(data)) return null
  let at = 13 + colorTableBytes(data[10])
  while (data[at] === 0x21) at = afterDataBlocks(data, at + 2)
  if (data[at] !== 0x2c || at + 9 > data.byteLength) return null
  const read = (offset: number) => data[at + offset] + data[at + offset + 1] * 256
  return { width: read(1) + read(5), height: read(3) + read(7) }
}

const animated = new WeakMap<Uint8Array, boolean>()

/** Whether an image's bytes are a GIF of more than one frame, read once for each array. */
export function isAnimatedGIF(data: Uint8Array): boolean {
  let known = animated.get(data)
  if (known === undefined) {
    known = isGIF(data) && hasSecondFrame(data)
    animated.set(data, known)
  }
  return known
}

/** What an animated paint plays: a video's clip, or a GIF. */
export interface MediaSource {
  kind: 'video' | 'gif'
  /** The clip's or GIF's name among the document's stored bytes. */
  hash: string
}

/**
 * What `paint` plays in preview and present, or null for a paint that stands still. `images` are
 * the document's stored bytes, which say whether an image paint without an animation of its own
 * paints an animated GIF.
 */
export function mediaSourceOf(
  paint: Pick<Fill, 'type' | 'imageHash' | 'videoHash' | 'animatedImageHash'>,
  images: ReadonlyMap<string, Uint8Array>
): MediaSource | null {
  if (paint.type === 'VIDEO')
    return paint.videoHash && images.has(paint.videoHash)
      ? { kind: 'video', hash: paint.videoHash }
      : null
  if (paint.type !== 'IMAGE') return null
  const hash = paint.animatedImageHash ?? paint.imageHash
  // A painted picture stands still, and asking for its bytes would have its whole file made.
  if (hash === undefined || isLazyImageName(hash)) return null
  const bytes = images.get(hash)
  return bytes && isAnimatedGIF(bytes) ? { kind: 'gif', hash } : null
}

/**
 * The name a paint's frames are drawn under while it plays: its clip's or GIF's, since two videos
 * may share one poster frame, and its image's for everything else.
 */
export function playedImageHash(
  paint: Pick<Fill, 'type' | 'imageHash' | 'videoHash' | 'animatedImageHash'>
): string | undefined {
  if (paint.type === 'VIDEO') return paint.videoHash ?? paint.imageHash
  if (paint.type === 'IMAGE') return paint.animatedImageHash ?? paint.imageHash
  return undefined
}

/** The clips and GIFs `paints` play, by their names. */
export function playedPaintHashes(paints: Iterable<Fill>): string[] {
  return [...paints].flatMap((paint) => {
    if (paint.type === 'VIDEO') return paint.videoHash ?? []
    if (paint.type === 'IMAGE') return paint.animatedImageHash ?? []
    return []
  })
}

/** How a video plays, every setting filled in. */
export interface ResolvedVideoPlayback {
  autoplay: boolean
  loop: boolean
  muted: boolean
  /** Seconds into the clip where it starts and starts over. */
  start: number
  /** Seconds into the clip where it ends, or null for the clip's own end. */
  end: number | null
  rate: number
}

const seconds = (value: number | undefined) =>
  value !== undefined && Number.isFinite(value) && value > 0 ? value / 1000 : 0

/**
 * How a VIDEO paint plays, with the default for each setting it leaves out: it plays by itself,
 * over and over, without sound. Settings may come from a file or a collaborator, so a value out of
 * range falls back too.
 */
export function videoPlaybackOf(paint: Pick<Fill, 'videoPlayback'>): ResolvedVideoPlayback {
  const playback: VideoPlayback = paint.videoPlayback ?? {}
  const start = seconds(playback.startTimeMs)
  const end = seconds(playback.endTimeMs)
  const rate = playback.playbackRate
  return {
    autoplay: playback.autoplay !== false,
    loop: playback.loop !== false,
    muted: playback.muted !== false,
    start,
    end: end > start ? end : null,
    rate: rate !== undefined && Number.isFinite(rate) && rate > 0 ? clamp(rate, 0.25, 4) : 1
  }
}

type PaintedLayer = Pick<SceneNode, 'fills' | 'strokes'>

function layerVideos(layer: PaintedLayer): Fill[] {
  return [...layer.fills, ...layer.strokes].filter((paint) => paint.type === 'VIDEO')
}

/**
 * How a layer plays its videos, which Figma keeps once for the layer: of several videos the
 * topmost one shown says it for all of them.
 */
export function layerVideoPlayback(layer: PaintedLayer): VideoPlayback | undefined {
  const videos = layerVideos(layer).filter((paint) => paint.videoPlayback)
  return (videos.findLast((paint) => paint.visible) ?? videos.at(-1))?.videoPlayback
}

/**
 * A style's `paints` as `layer` plays them. A style gives a layer its paints but not how they
 * play, which is the layer's own: its videos play as those before them did, or by default, though
 * another clip is not cut where the one before it was.
 */
export function playedByLayer<T extends Fill>(paints: T[], layer: PaintedLayer): T[] {
  if (!paints.some((paint) => paint.type === 'VIDEO')) return paints
  const playback = layerVideoPlayback(layer)
  const clips = new Set(layerVideos(layer).map((paint) => paint.videoHash))
  return paints.map((paint) => {
    if (paint.type !== 'VIDEO') return paint
    const { videoPlayback: _style, ...rest } = paint
    // The field left out is optional, so what is left is still a `T`.
    if (!playback) return rest as T
    const videoPlayback = clips.has(paint.videoHash)
      ? { ...playback }
      : omit(playback, ['startTimeMs', 'endTimeMs'])
    return { ...paint, videoPlayback }
  })
}

/** `paint` without the clip, animation and settings of the media it showed before. */
function withoutMedia<T extends Fill>(paint: T): T {
  const {
    imageHash: _image,
    videoHash: _video,
    videoPlayback: _playback,
    videoTimeline: _timeline,
    animatedImageHash: _animated,
    animationFrame: _frame,
    ...rest
  } = paint
  // Every field left out is optional, so what is left is still a `T`.
  return rest as T
}

/** `paint` showing the image stored as `hash`, as an animated paint when its bytes are a GIF. */
export function withImage<T extends Fill>(paint: T, hash: string, bytes: Uint8Array): T {
  return {
    ...withoutMedia(paint),
    type: 'IMAGE',
    imageHash: hash,
    ...(isAnimatedGIF(bytes) && { animatedImageHash: hash }),
    imageScaleMode: paint.imageScaleMode ?? 'FILL'
  }
}

/** `paint` playing the clip stored as `video`, whose still frame is stored as `poster`. */
export function withVideo<T extends Fill>(paint: T, video: string, poster: string): T {
  return {
    ...withoutMedia(paint),
    type: 'VIDEO',
    imageHash: poster,
    videoHash: video,
    // A replaced clip keeps how the one before it played, though not where it was cut.
    videoPlayback: {
      autoplay: paint.videoPlayback?.autoplay ?? true,
      loop: paint.videoPlayback?.loop ?? true,
      muted: paint.videoPlayback?.muted ?? true
    },
    imageScaleMode: paint.imageScaleMode ?? 'FILL'
  }
}
