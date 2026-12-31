/**
 * Less alpha than this and a drawn pixel's colour is a poor one to spread: the canvas keeps
 * colours multiplied with their alpha in whole steps, so at an alpha of 16 one is off by up to 8.
 */
const TRUE_COLOR_ALPHA = 16

/**
 * `png` with the colour at each edge carried on under the see-through pixels beside it, for
 * textures. An engine that draws a picture smaller blends neighbouring pixels, also those nobody
 * sees, and the canvas writes those as black. What can be seen keeps its colour and alpha.
 */
export async function bleedPNG(png: Uint8Array): Promise<Uint8Array<ArrayBuffer>> {
  const { bleedEdges, decodePNG, encodePNG } = await import('@open-pencil/pixels')
  const grid = await decodePNG(png)
  const spread = grid.clone()
  for (const [key, tile] of bleedEdges(grid, { solid: TRUE_COLOR_ALPHA }).after) {
    if (!tile) continue
    const seen = grid.tiles.get(key)
    if (seen) {
      for (let o = 0; o < tile.length; o += 4) {
        if (seen[o + 3] > 0) tile.set(seen.subarray(o, o + 4), o)
      }
    }
    spread.tiles.set(key, tile)
  }
  return encodePNG(spread)
}
