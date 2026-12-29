import type { Canvas } from '@open-pencil/canvaskit'

import type { SkiaRenderer } from '#core/canvas/renderer/skia'

import { deviceFrame, uprightScreen, type DevicePart, type PlayedDevice } from './frame'

/** The greys a device is drawn in, light enough at its rim to be told from black around it. */
const TONES: Readonly<Record<DevicePart['tone'], readonly [number, number, number]>> = {
  rim: [0.36, 0.36, 0.38],
  body: [0.07, 0.07, 0.08],
  key: [0.27, 0.27, 0.29],
  metal: [0.56, 0.56, 0.58],
  lens: [0.2, 0.21, 0.26]
}

/** Draws in a device's upright space on a canvas whose origin is its screen's corner as held. */
function upright(canvas: Canvas, device: PlayedDevice, draw: () => void): void {
  canvas.save()
  if (device.turned) {
    canvas.translate(0, device.screen.height)
    canvas.rotate(-90, 0, 0)
  }
  draw()
  canvas.restore()
}

function drawParts(r: SkiaRenderer, canvas: Canvas, parts: readonly DevicePart[]): void {
  const paint = new r.ck.Paint()
  paint.setAntiAlias(true)
  for (const { x, y, width, height, radius, tone } of parts) {
    const [red, green, blue] = TONES[tone]
    paint.setColor(r.ck.Color4f(red, green, blue, 1))
    canvas.drawRRect(r.ck.RRectXY(r.ck.XYWHRect(x, y, width, height), radius, radius), paint)
  }
  paint.delete()
}

/** The screen of a device as it is held, with its round corners. */
export function deviceScreenShape(r: SkiaRenderer, device: PlayedDevice) {
  const { width, height } = device.screen
  const { radius } = deviceFrame(device)
  return r.ck.RRectXY(r.ck.XYWHRect(0, 0, width, height), radius, radius)
}

/** Draws a device without what is on its screen, which is `background` until a screen covers it. */
export function drawDeviceBack(
  r: SkiaRenderer,
  canvas: Canvas,
  device: PlayedDevice,
  background: Float32Array
): void {
  upright(canvas, device, () => {
    const { back, radius } = deviceFrame(device)
    drawParts(r, canvas, back)
    const { width, height } = uprightScreen(device)
    const paint = new r.ck.Paint()
    paint.setAntiAlias(true)
    paint.setColor(background)
    canvas.drawRRect(r.ck.RRectXY(r.ck.XYWHRect(0, 0, width, height), radius, radius), paint)
    paint.delete()
  })
}

/** Draws what covers part of a device's screen, over what the screen shows. */
export function drawDeviceFront(r: SkiaRenderer, canvas: Canvas, device: PlayedDevice): void {
  upright(canvas, device, () => drawParts(r, canvas, deviceFrame(device).front))
}
