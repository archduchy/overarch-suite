import { zlibSync } from 'fflate'

import type { RGBAImage } from '#core/io/formats/raster'

const SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]
const CHANNELS = 4
const RGBA = 6
const FILTER_UP = 2
const POLYNOMIAL = 0xedb88320

const TABLE = Uint32Array.from({ length: 256 }, (_, index) => {
  let value = index
  for (let bit = 0; bit < 8; bit++) value = value & 1 ? (value >>> 1) ^ POLYNOMIAL : value >>> 1
  return value
})

function crc32(bytes: Uint8Array): number {
  let value = 0xffffffff
  for (const byte of bytes) value = (value >>> 8) ^ TABLE[(value ^ byte) & 0xff]
  return (value ^ 0xffffffff) >>> 0
}

function chunk(name: string, body: Uint8Array): Uint8Array {
  const result = new Uint8Array(body.length + 12)
  const view = new DataView(result.buffer)
  view.setUint32(0, body.length)
  result.set(new TextEncoder().encode(name), 4)
  result.set(body, 8)
  view.setUint32(body.length + 8, crc32(result.subarray(4, body.length + 8)))
  return result
}

/**
 * `image` as a PNG that keeps the colour of see-through pixels, which the canvas's own encoder
 * may drop; Roblox shows it when it blends a picture's edges.
 */
export function encodePNG({ width, height, data }: RGBAImage): Uint8Array {
  const stride = width * CHANNELS
  const rows = new Uint8Array((stride + 1) * height)
  for (let y = 0; y < height; y++) {
    const at = y * (stride + 1)
    rows[at] = FILTER_UP
    for (let x = 0; x < stride; x++) {
      const above = y > 0 ? data[(y - 1) * stride + x] : 0
      rows[at + 1 + x] = data[y * stride + x] - above
    }
  }
  const header = new Uint8Array(13)
  const view = new DataView(header.buffer)
  view.setUint32(0, width)
  view.setUint32(4, height)
  header.set([8, RGBA], 8)
  const parts = [
    Uint8Array.from(SIGNATURE),
    chunk('IHDR', header),
    chunk('sRGB', new Uint8Array(1)),
    chunk('IDAT', zlibSync(rows, { level: 9 })),
    chunk('IEND', new Uint8Array())
  ]
  const result = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0))
  let at = 0
  for (const part of parts) {
    result.set(part, at)
    at += part.length
  }
  return result
}
