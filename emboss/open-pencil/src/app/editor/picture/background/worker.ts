/// <reference lib="webworker" />
/** Reads a picture and removes its plain background off the main thread, which takes seconds. */
import { noop } from 'es-toolkit/function'

import {
  removePlainBackground,
  takeApart,
  type RemovalOptions,
  type RGBAImage
} from '@open-pencil/core/images'
import { errorMessage } from '@open-pencil/std/errors'

import type {
  BackgroundOutcome,
  BackgroundRequest,
  BackgroundResponse,
  KeptParts
} from './protocol'

declare let self: DedicatedWorkerGlobalScope

/** Pixels are held several times over while they are worked on: 50 million need about 1 GB. */
const MAX_PIXELS = 50_000_000
/** A shared board's host takes no larger picture, and one that grew this much helps nobody. */
const MAX_PNG_BYTES = 100 * 1024 * 1024

let picture: Promise<RGBAImage | null> | undefined

/** The picture's pixels, upright and in sRGB; null when it is too large to work on. */
async function decode(bytes: Uint8Array<ArrayBuffer>): Promise<RGBAImage | null> {
  const bitmap = await createImageBitmap(new Blob([bytes]))
  try {
    const { width, height } = bitmap
    if (width * height > MAX_PIXELS) return null
    const context = contextOf(new OffscreenCanvas(width, height))
    context.drawImage(bitmap, 0, 0)
    return context.getImageData(0, 0, width, height)
  } finally {
    bitmap.close()
  }
}

function contextOf(canvas: OffscreenCanvas): OffscreenCanvasRenderingContext2D {
  const context = canvas.getContext('2d', { willReadFrequently: true })
  if (!context) throw new Error('The picture could not be drawn')
  return context
}

async function encode({ data, width, height }: RGBAImage): Promise<Uint8Array<ArrayBuffer>> {
  const canvas = new OffscreenCanvas(width, height)
  const pixels = new ImageData(width, height)
  pixels.data.set(data)
  contextOf(canvas).putImageData(pixels, 0, 0)
  const blob = await canvas.convertToBlob({ type: 'image/png' })
  return new Uint8Array(await blob.arrayBuffer())
}

/** The mask and the colours that give `result`; null when their file would be too large. */
async function keep(before: RGBAImage, result: RGBAImage): Promise<KeptParts | null> {
  const { colors, mask } = takeApart(before, result)
  const whole = colors && (await encode(colors))
  if (whole && whole.byteLength > MAX_PNG_BYTES) return null
  return { colors: whole, mask: await encode(mask) }
}

async function remove(options: RemovalOptions): Promise<BackgroundOutcome> {
  if (!picture) throw new Error('No picture was given')
  const pixels = await picture
  if (!pixels) return { status: 'refused', reason: 'too-large' }
  const result = removePlainBackground(pixels, options)
  if (result.status === 'refused') return result
  const png = await encode(result.image)
  if (png.byteLength > MAX_PNG_BYTES) return { status: 'refused', reason: 'too-large' }
  const { doubt, removed, holes } = result
  return { status: 'done', png, parts: await keep(pixels, result.image), doubt, removed, holes }
}

function buffersOf(outcome: BackgroundOutcome | null): ArrayBuffer[] {
  if (outcome?.status !== 'done') return []
  const { png, parts } = outcome
  return [png, parts?.colors, parts?.mask].flatMap((bytes) => (bytes ? [bytes.buffer] : []))
}

function respond(response: BackgroundResponse) {
  self.postMessage(response, buffersOf(response.type === 'outcome' ? response.outcome : null))
}

async function reply(id: number, options: RemovalOptions) {
  try {
    respond({ type: 'outcome', id, outcome: await remove(options) })
  } catch (error) {
    respond({ type: 'failed', id, error: errorMessage(error) })
  }
}

self.addEventListener('message', ({ data }: MessageEvent<BackgroundRequest>) => {
  if (data.type === 'load') {
    picture = decode(data.bytes)
    // Whoever asks for its background to go learns why it cannot be read.
    picture.catch(noop)
    return
  }
  void reply(data.id, data.options)
})
