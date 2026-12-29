import { useEventListener } from '@vueuse/core'

import type { CanvasKit } from '@open-pencil/canvaskit'
import type { ResolvedVideoPlayback } from '@open-pencil/scene-graph/media'
import { isAbortError } from '@open-pencil/std/errors'

import { openClip } from './poster'

/** A clip or GIF being played: what the player drives, whichever decodes it. */
export interface PlayingClip {
  play(): void
  pause(): void
  configure(playback: ResolvedVideoPlayback): void
  /** The frame to show at `now`, or null while the one shown last still stands. */
  nextFrame(now: number): HTMLVideoElement | ImageData | null
  /** The frame it stands at, to show again on a canvas that lost it. */
  currentFrame(): HTMLVideoElement | ImageData | null
  /** Whether it reached its end and stays there until played again. */
  ended(): boolean
  dispose(): void
}

export function createVideoClip(
  bytes: Uint8Array,
  playback: ResolvedVideoPlayback,
  onFailed: (error: unknown) => void
): PlayingClip {
  const { video, close } = openClip(bytes)
  let settings = playback
  let shownTime = -1
  let ended = false

  const ready = () => video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA && video.videoWidth > 0

  function configure(next: ResolvedVideoPlayback) {
    settings = next
    video.muted = next.muted
    // A cut clip starts over at its own start, which the element knows nothing of.
    video.loop = next.loop && next.start === 0 && next.end === null
    video.playbackRate = next.rate
  }

  async function start() {
    try {
      await video.play()
    } catch (error) {
      // Paused again, or disposed, before it began.
      if (isAbortError(error)) return
      // A browser plays sound only once the page was clicked; the video then runs without it.
      if (error instanceof DOMException && error.name === 'NotAllowedError' && !video.muted) {
        video.muted = true
        await start()
        return
      }
      onFailed(error)
    }
  }

  const stopListening = [
    useEventListener(video, 'loadedmetadata', () => {
      // The canvas compares these with the texture it has, to use it again.
      video.width = video.videoWidth
      video.height = video.videoHeight
      if (settings.start > 0) video.currentTime = settings.start
    }),
    useEventListener(video, 'error', () => onFailed(video.error))
  ]
  configure(playback)

  return {
    configure,
    play() {
      if (ended) video.currentTime = settings.start
      ended = false
      void start()
    },
    pause: () => video.pause(),
    nextFrame() {
      const done = video.ended || (settings.end !== null && video.currentTime >= settings.end)
      if (done && !ended && !video.loop) {
        if (settings.loop) {
          video.currentTime = settings.start
          void start()
        } else {
          video.pause()
          ended = true
        }
      }
      if (!ready() || video.seeking || video.currentTime === shownTime) return null
      shownTime = video.currentTime
      return video
    },
    currentFrame: () => (ready() ? video : null),
    ended: () => ended,
    dispose() {
      for (const stop of stopListening) stop()
      close()
    }
  }
}

/** The shortest a GIF's frame shows: browsers slow one that asks for less to this. */
const MIN_FRAME_MS = 20
const DEFAULT_FRAME_MS = 100

/** Plays a GIF's bytes, or returns null when they cannot be read. */
export function createGIFClip(ck: CanvasKit, bytes: Uint8Array): PlayingClip | null {
  const animation = ck.MakeAnimatedImageFromEncoded(bytes)
  if (!animation) return null
  const info = {
    width: animation.width(),
    height: animation.height(),
    colorType: ck.ColorType.RGBA_8888,
    alphaType: ck.AlphaType.Unpremul,
    colorSpace: ck.ColorSpace.SRGB
  }
  const frameMs = (duration: number) => (duration < MIN_FRAME_MS ? DEFAULT_FRAME_MS : duration)
  /** When the next frame is due, or null while it is held and the clock stands. */
  let dueAt: number | null = null
  let ended = false

  function pixels(): ImageData | null {
    const image = animation?.makeImageAtCurrentFrame()
    const data = image?.readPixels(0, 0, info)
    image?.delete()
    return data ? new ImageData(Uint8ClampedArray.from(data), info.width, info.height) : null
  }

  return {
    configure: () => undefined,
    play() {
      if (ended) animation.reset()
      ended = false
    },
    pause() {
      dueAt = null
    },
    nextFrame(now) {
      if (ended) return null
      if (dueAt === null) {
        dueAt = now + frameMs(animation.currentFrameDuration())
        return pixels()
      }
      if (now < dueAt) return null
      // One frame at a time: a canvas that falls behind plays slower rather than catching up.
      const duration = animation.decodeNextFrame()
      // CanvasKit gives no time for the last frame of a GIF that does not repeat again.
      if (duration < 0) ended = true
      else dueAt = now + frameMs(duration)
      return pixels()
    },
    currentFrame: pixels,
    ended: () => ended,
    dispose: () => animation.delete()
  }
}
