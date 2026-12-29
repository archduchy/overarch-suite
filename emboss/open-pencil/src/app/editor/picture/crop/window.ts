import { clamp } from 'es-toolkit/math'

import type { Rect, Size, Vector } from '@open-pencil/scene-graph/primitives'

/** Which edges a handle of the crop frame moves: -1 the left or top one, 1 the right or bottom. */
export interface CropHandle {
  x: -1 | 0 | 1
  y: -1 | 0 | 1
}

/** The smallest frame, in the layer's own pixels, unless the picture itself is smaller. */
const SMALLEST = 1

/** The part of `rect` inside `bounds`, or all of `bounds` where they do not meet. */
function inside(rect: Rect, bounds: Rect): Rect {
  const x = Math.max(rect.x, bounds.x)
  const y = Math.max(rect.y, bounds.y)
  const width = Math.min(rect.x + rect.width, bounds.x + bounds.width) - x
  const height = Math.min(rect.y + rect.height, bounds.y + bounds.height) - y
  return width > 0 && height > 0 ? { x, y, width, height } : bounds
}

/** `frame` moved by `delta`, stopping at the picture's edges. */
export function movedFrame(frame: Rect, delta: Vector, bounds: Rect): Rect {
  return {
    ...frame,
    x: clamp(frame.x + delta.x, bounds.x, bounds.x + bounds.width - frame.width),
    y: clamp(frame.y + delta.y, bounds.y, bounds.y + bounds.height - frame.height)
  }
}

/** The largest size of the shape `ratio`, width by height, that fits in `size`. */
function largestOf(ratio: number, size: Size): Size {
  const width = Math.min(size.width, size.height * ratio)
  return { width, height: width / ratio }
}

/** `frame` in the shape `ratio`, around the same middle and no larger than before. */
export function shapedFrame(frame: Rect, ratio: number | null, bounds: Rect): Rect {
  if (ratio === null) return frame
  const size = largestOf(ratio, frame)
  const x = frame.x + (frame.width - size.width) / 2
  const y = frame.y + (frame.height - size.height) / 2
  return movedFrame({ x, y, ...size }, { x: 0, y: 0 }, bounds)
}

/** The frame a crop starts from: what the layer shows of its picture now. */
export function startFrame(layer: Size, ratio: number | null, bounds: Rect): Rect {
  const shown = inside({ x: 0, y: 0, width: layer.width, height: layer.height }, bounds)
  return shapedFrame(shown, ratio, bounds)
}

/** How far a side may reach when `direction` says which edge moves. */
function reach(at: number, length: number, direction: number, start: number, whole: number) {
  if (direction === 0) return whole
  return direction > 0 ? start + whole - at : at + length - start
}

/** Where a side starts once it is `next` long: the edge that did not move stays. */
function placed(at: number, length: number, next: number, direction: number): number {
  if (direction === 0) return at + (length - next) / 2
  return direction > 0 ? at : at + length - next
}

/** `frame` with the edges of `handle` moved by `delta`, in the shape `ratio` unless it is free. */
export function resizedFrame(
  frame: Rect,
  handle: CropHandle,
  delta: Vector,
  bounds: Rect,
  ratio: number | null
): Rect {
  const room = {
    width: reach(frame.x, frame.width, handle.x, bounds.x, bounds.width),
    height: reach(frame.y, frame.height, handle.y, bounds.y, bounds.height)
  }
  let width = frame.width + handle.x * delta.x
  let height = frame.height + handle.y * delta.y
  if (ratio === null) {
    width = clamp(width, Math.min(SMALLEST, room.width), room.width)
    height = clamp(height, Math.min(SMALLEST, room.height), room.height)
  } else {
    // A corner follows whichever way it is dragged further.
    const wide = Math.abs(width - frame.width) >= Math.abs(height - frame.height) * ratio
    const largest = largestOf(ratio, room).width
    const smallest = Math.min(largest, Math.max(SMALLEST, SMALLEST * ratio))
    width = clamp(wide ? width : height * ratio, smallest, largest)
    height = width / ratio
  }
  const next = {
    x: placed(frame.x, frame.width, width, handle.x),
    y: placed(frame.y, frame.height, height, handle.y),
    width,
    height
  }
  return movedFrame(next, { x: 0, y: 0 }, bounds)
}

/** `frame` with one of its numbers typed in; a new width or height keeps the top left corner. */
export function typedFrame(
  frame: Rect,
  field: keyof Rect,
  value: number,
  bounds: Rect,
  ratio: number | null
): Rect {
  if (!Number.isFinite(value)) return frame
  const change = value - frame[field]
  if (field === 'x') return movedFrame(frame, { x: change, y: 0 }, bounds)
  if (field === 'y') return movedFrame(frame, { x: 0, y: change }, bounds)
  const wide = field === 'width'
  const handle: CropHandle = ratio === null ? { x: wide ? 1 : 0, y: wide ? 0 : 1 } : { x: 1, y: 1 }
  const delta = wide ? { x: change, y: 0 } : { x: 0, y: change }
  return resizedFrame(frame, handle, delta, bounds, ratio)
}
