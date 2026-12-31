import {
  Mask,
  twoLinesKind,
  workTiles,
  type TileGrid,
  type TwoLines,
  type WorkerPool,
  type WorkOptions
} from '@open-pencil/pixels'

/** What two lines cut out of `picture`: its colours without what lay behind, and a new mask. */
export async function cutBetweenLines(
  pool: WorkerPool | null,
  picture: TileGrid,
  lines: TwoLines,
  options?: WorkOptions
): Promise<{ colors: TileGrid; mask: Mask }> {
  const colors = picture.clone()
  const mask = new Mask(picture.width, picture.height)
  await workTiles(
    pool,
    twoLinesKind,
    lines,
    { pictures: { picture }, masks: {} },
    picture.allKeys(),
    (key, made) => {
      if (made.tile) colors.tiles.set(key, made.tile)
      else if (made.tile === null) colors.tiles.delete(key)
      if (made.mask) mask.tiles.set(key, made.mask)
    },
    options
  )
  return { colors, mask }
}
