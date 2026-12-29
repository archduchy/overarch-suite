import { describe, expect, test } from 'bun:test'

import { gifOf, jpegOf, pngOf } from '#collab-tests/hosting/pictures'
import { findImageFault } from '#collab/hosting/gate/images'

import { computeImageHash } from '@open-pencil/scene-graph/images'

const fault = (bytes: Uint8Array) => findImageFault(computeImageHash(bytes), bytes)

describe('the pictures a guest may bring', () => {
  test.each([
    ['a photo of 48 megapixels', jpegOf(8064, 6048)],
    ['a photo of 200 megapixels', jpegOf(16_320, 12_240)],
    ['a photo with padded markers', jpegOf(8064, 6048, 0xc0, [0xff, 0xff])],
    ['an arithmetic-coded photo', jpegOf(8064, 6048, 0xc9)],
    ['a photo of 48 megapixels as a PNG', pngOf(8064, 6048)],
    ['a drawing of 100 megapixels', pngOf(10_000, 10_000)],
    ['a GIF', gifOf(400, 400)],
    ['a video', new TextEncoder().encode('....ftypmp42....')]
  ])('may be %s', (_, bytes) => {
    expect(fault(bytes)).toBeNull()
  })

  test.each([
    ['a photo past any camera', jpegOf(16_384, 16_384)],
    ['the same with padded markers', jpegOf(16_384, 16_384, 0xc0, [0xff])],
    ['the same arithmetic-coded', jpegOf(16_384, 16_384, 0xca)],
    ['a drawing that takes more to decode than a photo', pngOf(12_000, 12_000)],
    ['a long strip', pngOf(20_000, 10)],
    ['a GIF larger than it says', gifOf(100, 16_000)],
    ['a GIF longer than it says', gifOf(100, 60_000)]
  ])('may not be %s', (_, bytes) => {
    expect(fault(bytes)).toContain('too large')
  })

  test('may not hide their size', () => {
    expect(fault(new Uint8Array([0x42, 0x4d, 1, 2, 3]))).toContain('cannot be read')
  })
})
