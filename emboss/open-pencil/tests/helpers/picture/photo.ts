/** Photos as a phone stores them: turned by an Exif note rather than in their pixels. */
import { getCanvasKit } from '@open-pencil/core/canvaskit'
import { expectDefined } from '@open-pencil/test-support/assert'

const ck = await getCanvasKit()

/** The Exif segment that says how a JPEG's stored pixels are turned to be shown. */
function orientationSegment(orientation: number): number[] {
  const tiff = [0x4d, 0x4d, 0, 0x2a, 0, 0, 0, 8, 0, 1, 1, 0x12, 0, 3, 0, 0, 0, 1, 0, orientation]
  const body = [...new TextEncoder().encode('Exif'), 0, 0, ...tiff, 0, 0, 0, 0, 0, 0]
  return [0xff, 0xe1, 0, body.length + 2, ...body]
}

/** A 400 by 200 JPEG of eight color bands and a dark top half, with an Exif orientation of 1 to 8. */
export function turnedJPEG(orientation: number): Uint8Array<ArrayBuffer> {
  const surface = expectDefined(ck.MakeSurface(400, 200), 'surface')
  const canvas = surface.getCanvas()
  const paint = new ck.Paint()
  for (let band = 0; band < 8; band++) {
    for (const [half, light] of [120, 250].entries()) {
      paint.setColor(ck.Color((light * band) / 8, light, light - (light * band) / 8))
      canvas.drawRect(ck.XYWHRect(band * 50, half * 100, 50, 100), paint)
    }
  }
  const image = surface.makeImageSnapshot()
  const bytes = expectDefined(image.encodeToBytes(ck.ImageFormat.JPEG, 95), 'JPEG')
  image.delete()
  paint.delete()
  surface.delete()
  return new Uint8Array([
    ...bytes.subarray(0, 2),
    ...orientationSegment(orientation),
    ...bytes.subarray(2)
  ])
}

/** The size a picture is drawn at, as the canvas decodes it. */
export function decodedSize(bytes: Uint8Array) {
  const image = expectDefined(ck.MakeImageFromEncoded(bytes), 'image')
  const size = { width: image.width(), height: image.height() }
  image.delete()
  return size
}
