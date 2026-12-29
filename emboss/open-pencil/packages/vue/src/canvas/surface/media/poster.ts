import { useEventListener } from '@vueuse/core'
import { withTimeout } from 'es-toolkit/promise'

import type { VideoPoster } from '@open-pencil/core'
import { videoMimeType } from '@open-pencil/scene-graph/media'

/** How long a clip may take to show its first frame before it counts as one that cannot be played. */
const FIRST_FRAME_MS = 20_000
/** The longest side a poster is kept at, that of a placed picture. */
const MAX_POSTER_EDGE = 4096

/** A `<video>` holding `clip`, silent and unshown, and what lets go of the clip again. */
export function openClip(clip: Uint8Array): { video: HTMLVideoElement; close: () => void } {
  const video = document.createElement('video')
  const type = videoMimeType(clip) ?? undefined
  const url = URL.createObjectURL(new Blob([Uint8Array.from(clip)], { type }))
  video.muted = true
  video.playsInline = true
  video.preload = 'auto'
  video.src = url
  return {
    video,
    close() {
      video.pause()
      // Without this a browser keeps the decoder and the clip's bytes until it collects the element.
      video.removeAttribute('src')
      video.load()
      URL.revokeObjectURL(url)
    }
  }
}

function firstFrame(video: HTMLVideoElement): Promise<void> {
  return new Promise((resolve, reject) => {
    useEventListener(video, 'loadeddata', () => resolve(), { once: true })
    useEventListener(
      video,
      'error',
      () => reject(new Error(video.error?.message || 'The video cannot be played')),
      { once: true }
    )
  })
}

/** Decodes a clip's first frame as a PNG; rejects when this browser cannot play the clip. */
export async function readVideoPoster(clip: Uint8Array): Promise<VideoPoster> {
  const { video, close } = openClip(clip)
  try {
    await withTimeout(() => firstFrame(video), FIRST_FRAME_MS)
    const { videoWidth: width, videoHeight: height } = video
    // A file with sound alone loads too, but shows nothing.
    if (width === 0 || height === 0) throw new Error('The file holds no picture')
    const scale = Math.min(1, MAX_POSTER_EDGE / Math.max(width, height))
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1, Math.round(width * scale))
    canvas.height = Math.max(1, Math.round(height * scale))
    const context = canvas.getContext('2d')
    if (!context) throw new Error('No canvas to draw the frame on')
    context.drawImage(video, 0, 0, canvas.width, canvas.height)
    const png = await new Promise<Blob | null>((resolve) => {
      canvas.toBlob(resolve, 'image/png')
    })
    if (!png) throw new Error('The frame could not be encoded')
    return { width, height, image: new Uint8Array(await png.arrayBuffer()) }
  } finally {
    close()
  }
}
