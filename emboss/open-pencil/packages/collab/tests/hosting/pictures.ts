/** A PNG as its header tells it, which is all a board's host reads; `fill` tells two apart. */
export function pngOf(width: number, height: number, bytes = 33, fill = 0): Uint8Array {
  const png = new Uint8Array(bytes).fill(fill)
  png.set([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82])
  new DataView(png.buffer).setUint32(16, width)
  new DataView(png.buffer).setUint32(20, height)
  return png
}

/** A JPEG as its header tells it, of the coding `frame` names, with `padding` before its frame. */
export function jpegOf(
  width: number,
  height: number,
  frame = 0xc0,
  padding: readonly number[] = []
): Uint8Array {
  // prettier-ignore
  return new Uint8Array([
    0xff, 0xd8,
    0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, // APP0 "JFIF"
    0x01, 0x01, 0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x00,
    ...padding, 0xff, frame, 0x00, 0x11, 0x08, height >> 8, height & 255, width >> 8, width & 255, 0x03, // SOF0
    0x01, 0x22, 0x00, 0x02, 0x11, 0x01, 0x03, 0x11, 0x01,
    0xff, 0xd9
  ])
}

/** A GIF that says it is `side` pixels wide and high, whose first frame is `frame` of them. */
export function gifOf(side: number, frame: number): Uint8Array {
  const low = (value: number) => [value & 255, value >> 8]
  // prettier-ignore
  return new Uint8Array([
    ...new TextEncoder().encode('GIF89a'), ...low(side), ...low(side), 0x80, 0, 0, // Two colours
    0, 0, 0, 255, 255, 255,
    0x21, 0xf9, 4, 0, 0, 0, 0, 0, // How it is shown
    0x2c, 0, 0, 0, 0, ...low(frame), ...low(frame), 0, 2, 2, 0x44, 1, 0, 0x3b
  ])
}
