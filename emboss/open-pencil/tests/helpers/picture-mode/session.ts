import { getCanvasKit } from '@open-pencil/core/canvaskit'
import type { PictureSession, PixelColor } from '@open-pencil/core/pixels'
import { encodePNG, TileGrid } from '@open-pencil/pixels'
import { expectDefined } from '@open-pencil/test-support/assert'

import { setActiveEditorStore } from '@/app/editor/active-store'
import { startGesture, type Keys } from '@/app/editor/picture-mode/gesture'
import { openPicture } from '@/app/editor/picture-mode/open'
import { defaultPictureSettings, pictureSettings } from '@/app/editor/picture-mode/settings'
import { pictureMode, type PictureMode } from '@/app/editor/picture-mode/state'
import type { PictureTool } from '@/app/editor/picture-mode/tools'

import { addPicture, createEditorStore, type EditorStore } from '#tests/helpers/picture/document'

export const SIZE = 64
export const NONE: Keys = { shift: false, alt: false }
export const SHIFT: Keys = { shift: true, alt: false }
export const ALT: Keys = { shift: false, alt: true }

/** Blue on the left half, green on the right, and see-through in the bottom quarter. */
export function halves(): TileGrid {
  const rgba = new Uint8ClampedArray(SIZE * SIZE * 4)
  for (let y = 0; y < (SIZE * 3) / 4; y++) {
    for (let x = 0; x < SIZE; x++) {
      rgba.set(x < SIZE / 2 ? [0, 0, 255, 255] : [0, 255, 0, 255], (y * SIZE + x) * 4)
    }
  }
  return TileGrid.fromRgba(rgba, SIZE, SIZE)
}

export interface OpenPicture {
  store: EditorStore
  mode: PictureMode
  session: PictureSession
  id: string
}

export function withPicture(): { store: EditorStore; id: string } {
  const store = createEditorStore()
  const id = addPicture(store, new Uint8Array(encodePNG(halves())), { width: SIZE, height: SIZE })
  return { store, id }
}

/** A document in front whose one picture is open, with every tool as it is at first. */
export async function openHalves(): Promise<OpenPicture> {
  // What decodes the pictures; the app has it from the canvas.
  await getCanvasKit()
  Object.assign(pictureSettings, defaultPictureSettings())
  const { store, id } = withPicture()
  setActiveEditorStore(store)
  await openPicture(store, id)
  const mode = pictureMode(store)
  return { store, mode, id, session: expectDefined(mode.session, 'open picture') }
}

type Place = readonly [x: number, y: number]

/** Presses at the first place, goes over the others and lets go, one pixel of it one of the screen. */
export function drag(
  mode: PictureMode,
  tool: PictureTool,
  [from, ...over]: readonly [Place, ...Place[]],
  keys: Keys = NONE
): void {
  mode.tool = tool
  const [x, y] = from
  const gesture = startGesture({
    mode,
    point: { x, y, pressure: 1 },
    keys,
    scale: 1,
    matrix: [1, 0, 0, 1, 0, 0],
    at: { x, y }
  })
  for (const [toX, toY] of over) gesture?.move([{ x: toX, y: toY, pressure: 1 }], keys)
  gesture?.end()
}

/** Waits until every edit being worked out is done. */
export async function settled(mode: PictureMode): Promise<void> {
  for (let turn = 0; turn < 500 && mode.working > 0; turn++) await Bun.sleep(1)
  if (mode.working > 0) throw new Error('An edit never finished')
}

export const RED: PixelColor = [255, 0, 0, 255]
export const BLUE: PixelColor = [0, 0, 255, 255]
export const GREEN: PixelColor = [0, 255, 0, 255]
export const CLEAR: PixelColor = [0, 0, 0, 0]

export const labels = (store: EditorStore): string[] =>
  store.undo.stacks.undo.map(({ label }) => label)
