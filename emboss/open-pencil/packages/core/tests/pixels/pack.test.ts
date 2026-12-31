import { describe, expect, spyOn, test } from 'bun:test'

import { TileGrid, WorkerPool, decodePNG, encodePNG } from '@open-pencil/pixels'

import { packPicture } from '#core/pixels/pack'

/** Three bands high, the middle one see-through. */
function threeBands(): TileGrid {
  const pixels = new Uint8Array(300 * 700 * 4)
  for (let at = 0; at < pixels.length; at += 4) {
    const y = Math.floor(at / 1200)
    if (y < 256 || y >= 512) pixels.set([at & 255, y & 255, 9, 200], at)
  }
  return TileGrid.fromRgba(pixels, 300, 700)
}

describe('packing a picture', () => {
  test('gives the file the picture has when packed at once, with breaks between its bands', async () => {
    let turns = 0
    const timer = setInterval(() => turns++, 0)
    const file = await packPicture(threeBands(), null)
    clearInterval(timer)
    expect(file).toEqual(encodePNG(threeBands()))
    expect(turns).toBeGreaterThan(0)
  })

  test('is done here when the workers fail', async () => {
    const warn = spyOn(console, 'warn').mockImplementation(() => undefined)
    const { port1, port2 } = new MessageChannel()
    const pool = new WorkerPool([port1])
    try {
      const packing = packPicture(threeBands(), pool)
      pool.close(new Error('The worker stopped'))
      expect((await decodePNG(await packing)).toRgba()).toEqual(threeBands().toRgba())
      expect(warn).toHaveBeenCalledTimes(1)
    } finally {
      warn.mockRestore()
      port1.close()
      port2.close()
    }
  })
})
