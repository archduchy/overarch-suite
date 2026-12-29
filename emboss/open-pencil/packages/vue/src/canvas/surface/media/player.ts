import type { SkiaRenderer } from '@open-pencil/core/canvas'
import type { SceneGraph } from '@open-pencil/scene-graph'
import type { Rect } from '@open-pencil/scene-graph/primitives'

import { createGIFClip, createVideoClip, type PlayingClip } from './clips'
import { mediaUnder, type MediaRoot, type PageMedia } from './page'

export interface MediaPlayerOptions {
  /** The document, whose images the clips are among. */
  graph: () => SceneGraph
  /** The renderer of the canvas the frames are drawn on, or null until it is ready. */
  getRenderer: () => SkiaRenderer | null
  /** Asks that canvas to draw again, as a new frame is ready. */
  markDirty: () => void
  /** Whether any of the page areas a clip fills is in view; one out of view pauses. */
  isShown?: (bounds: readonly Rect[]) => boolean
  /** Whether clips set to autoplay do, as they do not for someone who asked for less motion. */
  autoplays?: () => boolean
}

export interface MediaPlayer {
  /**
   * Plays the videos and animated GIFs painted under `roots`, such as the surfaces a prototype
   * shows, and stops all others. Call it again whenever the frame shown, the document, or the view
   * changes: what is still under the roots plays on without a break. A video set not to autoplay
   * keeps its still frame until `toggle` starts it.
   */
  play(roots: Iterable<MediaRoot>): void
  /**
   * Plays or pauses the videos the layer `nodeId` paints, from their start once they ended.
   * Returns false for a layer that paints none.
   */
  toggle(nodeId: string): boolean
  /**
   * Stops everything, shows the still frames again, and frees the decoders and textures. The
   * player can be used again.
   */
  stop(): void
}

interface Playing {
  media: PageMedia
  /** Null when its bytes could not be played: its still frame stays, and it is not tried again. */
  clip: PlayingClip | null
  bytes: Uint8Array
  /** Whether it should run, as set by autoplay and `toggle`. */
  wanted: boolean
  shown: boolean
  /** Whether a frame of it stands in for the still one. */
  drawn: boolean
  running: boolean
}

/**
 * A player of the videos and animated GIFs on one canvas. Each clip has one decoder whatever
 * number of layers paint it, and its frames replace the still frame wherever the canvas paints it,
 * so crops, masks, blend modes, and the layers above draw as usual. It needs no Vue: a preview or a
 * prototype player creates one for its canvas, calls `play` with the frame it shows, and `stop`
 * when it closes.
 */
export function createMediaPlayer(options: MediaPlayerOptions): MediaPlayer {
  const { graph, getRenderer, markDirty, isShown = () => true, autoplays = () => true } = options
  const playing = new Map<string, Playing>()
  let request: number | null = null
  /** What to play once the canvas has a renderer to draw the frames with. */
  let waiting: MediaRoot[] | null = null

  function fail(entry: Playing, error: unknown) {
    if (!entry.clip) return
    console.warn('Could not play a video', error)
    release(entry)
  }

  /** Lets go of a clip's decoder and shows its still frame again. */
  function release(entry: Playing) {
    entry.clip?.dispose()
    entry.clip = null
    entry.running = false
    entry.drawn = false
    getRenderer()?.setLiveImage(entry.media.hash, null, entry.media.nodeIds)
    markDirty()
  }

  function open(media: PageMedia, bytes: Uint8Array): Playing {
    const entry: Playing = {
      media,
      clip: null,
      bytes,
      wanted: autoplays() && (media.kind === 'gif' || media.playback.autoplay),
      shown: false,
      drawn: false,
      running: false
    }
    const ck = getRenderer()?.ck
    if (media.kind === 'video')
      entry.clip = createVideoClip(bytes, media.playback, (error) => fail(entry, error))
    else if (ck) entry.clip = createGIFClip(ck, bytes)
    return entry
  }

  /** Runs or pauses a clip as it is wanted and in view. */
  function drive(entry: Playing) {
    const run = entry.wanted && entry.shown
    if (!entry.clip || run === entry.running) return
    entry.running = run
    if (run) entry.clip.play()
    else entry.clip.pause()
  }

  function step(now: number) {
    request = null
    const renderer = getRenderer()
    if (renderer && waiting) play(waiting)
    let drew = false
    for (const entry of playing.values()) {
      if (!entry.clip || !renderer) continue
      // A canvas that was resized has a new surface, which lost the frame a paused clip stands at.
      const lost =
        entry.drawn && renderer.images.live.get(entry.media.hash)?.surface !== renderer.surface
      let frame = entry.running ? entry.clip.nextFrame(now) : null
      if (lost) frame ??= entry.clip.currentFrame()
      if (frame) {
        entry.drawn = renderer.setLiveImage(entry.media.hash, frame, entry.media.nodeIds)
        drew = true
      }
      if (!entry.running) continue
      if (entry.clip.ended()) {
        entry.wanted = false
        entry.running = false
      }
    }
    if (drew) markDirty()
    schedule()
  }

  /** Keeps drawing while anything runs, and draws `once` more when nothing does. */
  function schedule(once = false) {
    const runs = [...playing.values()].some((entry) => entry.running)
    if (once || waiting || runs) request ??= requestAnimationFrame(step)
    else if (request !== null) {
      cancelAnimationFrame(request)
      request = null
    }
  }

  function update(entry: Playing, media: PageMedia) {
    const { autoplay } = entry.media.playback
    entry.media = media
    if (media.playback.autoplay !== autoplay) entry.wanted = media.playback.autoplay && autoplays()
    entry.clip?.configure(media.playback)
    getRenderer()?.setLiveImageUsers(media.hash, media.nodeIds)
  }

  function play(roots: Iterable<MediaRoot>) {
    waiting = null
    if (!getRenderer()) {
      waiting = [...roots]
      schedule()
      return
    }
    const { images } = graph()
    const wanted = mediaUnder(graph(), roots)
    for (const [hash, entry] of playing) {
      if (wanted.has(hash) && images.get(hash) === entry.bytes) continue
      playing.delete(hash)
      release(entry)
    }
    for (const [hash, media] of wanted) {
      const bytes = images.get(hash)
      if (!bytes) continue
      let entry = playing.get(hash)
      if (entry) update(entry, media)
      else {
        entry = open(media, bytes)
        playing.set(hash, entry)
      }
      entry.shown = isShown(media.bounds)
      drive(entry)
    }
    schedule(playing.size > 0)
  }

  function toggle(nodeId: string): boolean {
    let found = false
    for (const entry of playing.values()) {
      if (entry.media.kind !== 'video' || !entry.clip || !entry.media.nodeIds.has(nodeId)) continue
      found = true
      entry.wanted = !entry.wanted
      drive(entry)
    }
    schedule()
    return found
  }

  function stop() {
    waiting = null
    for (const entry of playing.values()) release(entry)
    playing.clear()
    schedule()
  }

  return { play, toggle, stop }
}
