import type { PictureSession } from '@open-pencil/core/pixels'
import { maxOf, minOf } from '@open-pencil/std/arrays'
import { pictureToScreen, pixelScale } from '@open-pencil/vue/canvas/picture'

import type { EditorStore } from '@/app/editor/active-store'

function corners(session: PictureSession) {
  const { width, height } = session
  const points = [
    { x: 0, y: 0 },
    { x: width, y: 0 },
    { x: 0, y: height },
    { x: width, y: height }
  ].map((point) => session.toCanvas(point))
  const [xs, ys] = [points.map(({ x }) => x), points.map(({ y }) => y)]
  return {
    minX: minOf(xs),
    minY: minOf(ys),
    maxX: maxOf(xs),
    maxY: maxOf(ys)
  }
}

export function showWholePicture(store: EditorStore, session: PictureSession): void {
  const { minX, minY, maxX, maxY } = corners(session)
  store.zoomToBounds(minX, minY, maxX, maxY)
}

/** Has one pixel of the picture take one pixel of the screen. */
export function showActualSize(store: EditorStore, session: PictureSession): void {
  const taken = pixelScale(pictureToScreen(session, store.state))
  if (taken > 0) store.zoomToLevel(store.state.zoom / (taken * window.devicePixelRatio))
}
