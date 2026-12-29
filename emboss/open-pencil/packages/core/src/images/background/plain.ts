import { colorDistance2, findBackdrop, surfaceAt, type Backdrop } from './backdrop'
import { evenReach, findPockets, floodFromEdges, rippledReach } from './flood'
import { cutOut } from './matte'
import { nearColourShare } from './near-colour'
import {
  DEFAULT_REMOVAL,
  type RemovalDoubt,
  type RemovalOptions,
  type RemovalResult,
  type RGBAImage
} from './types'

/** Share of the border that must be one even colour for the background to go without asking. */
const SURE_SHARE = 0.72
/** A background whose brightness changes more than this is two backgrounds, or a scene. */
const WIDEST_RANGE = 90
/** Below this share there is no plain background to remove. */
const LEAST_SHARE = 0.5
/** A border that two plain colours cover less of than this shows a place, not a wall or a table. */
const LEAST_OF_TWO = 0.93
/** A colour that strays more than this is rougher than grain: stars, leaves, or waves. */
const ROUGHEST = 6

/** Most of the picture that may go although it is a steady, slightly different colour. */
const MOST_NEAR = 0.005

/** Below this strength no shadow goes. */
const SHADOWS_STAY = 0.2
/** Least of what the picture shows that must stay for it to count as cut out. */
const LEAST_LEFT = 0.002

/** Differences from the background are kept in quarters of a level, up to 63. */
export const DISTANCE_STEPS = 4

/** How far every pixel is from the background's colour, in quarters of a level. */
function distancesFrom(image: RGBAImage, backdrop: Backdrop): Uint8Array {
  const { data, width, height } = image
  const distances = new Uint8Array(width * height)
  const [red, green, blue] = backdrop.surfaces
  const stepX = 2 / Math.max(1, width - 1)
  const stepY = 2 / Math.max(1, height - 1)
  for (let row = 0, index = 0; row < height; row++) {
    const y = row * stepY - 1
    const r0 = surfaceAt(red, 0, y)
    const r1 = red[1] + red[4] * y
    const g0 = surfaceAt(green, 0, y)
    const g1 = green[1] + green[4] * y
    const b0 = surfaceAt(blue, 0, y)
    const b1 = blue[1] + blue[4] * y
    for (let column = 0; column < width; column++, index++) {
      const x = column * stepX - 1
      const at = index * 4
      const distance2 = colorDistance2(
        data[at] - (r0 + x * (r1 + x * red[3])),
        data[at + 1] - (g0 + x * (g1 + x * green[3])),
        data[at + 2] - (b0 + x * (b1 + x * blue[3]))
      )
      distances[index] = distance2 >= 4032 ? 255 : Math.sqrt(distance2) * DISTANCE_STEPS + 0.5
    }
  }
  return distances
}

/** Share of the picture's outline that is already see-through. */
function clearShare({ data, width, height }: RGBAImage): number {
  let clear = 0
  const count = 2 * (width + height)
  const look = (index: number) => {
    if (data[index * 4 + 3] < 128) clear++
  }
  for (let column = 0; column < width; column++) {
    look(column)
    look((height - 1) * width + column)
  }
  for (let row = 0; row < height; row++) {
    look(row * width)
    look(row * width + width - 1)
  }
  return clear / count
}

function visiblePixels({ data }: RGBAImage): number {
  let visible = 0
  for (let at = 3; at < data.length; at += 4) if (data[at] > 8) visible++
  return visible
}

/**
 * Whether the picture shows a whole place, as a landscape does: its border has more colours than a
 * wall and a table have. A person in a patterned shirt who fills the bottom of a picture has them
 * too, so a border that is mostly one steady colour is never a scene.
 */
function showsScene({ share, spread, shareOfTwo }: Backdrop): boolean {
  if (share < LEAST_SHARE) return true
  return shareOfTwo < LEAST_OF_TWO && (share < SURE_SHARE || spread > ROUGHEST)
}

/**
 * Removes a plain or evenly shaded background: the colour of the picture's border, wherever it
 * reaches from there. It has no idea what the picture shows, so it answers `refused` when the
 * border is not plain, and names a doubt when a person should look at the result first.
 */
export function removePlainBackground(
  image: RGBAImage,
  { strength, holes }: RemovalOptions = DEFAULT_REMOVAL
): RemovalResult {
  if (clearShare(image) > 0.3) return { status: 'refused', reason: 'clear' }
  const backdrop = findBackdrop(image)
  if (showsScene(backdrop)) return { status: 'refused', reason: 'busy' }

  const distances = distancesFrom(image, backdrop)
  // From about a third to three times as much, with 1 in the middle.
  const looseness = 8 ** (strength - 0.5)
  const reach = Math.min(40, (3.5 + 3 * backdrop.spread) * looseness)
  let local = evenReach(image.width, image.height, reach)
  // Lower keeps more: shadows must fade more softly to go, and near the bottom they all stay, so a
  // light part of the subject that went as one comes back.
  const softness = strength < SHADOWS_STAY ? 0 : Math.min(1, looseness)
  let flood = floodFromEdges(image, backdrop, distances, local, softness)
  const rippled = rippledReach(image, distances, flood.region, reach)
  if (rippled) {
    local = rippled
    flood = floodFromEdges(image, backdrop, distances, local, softness)
  }
  const count = image.width * image.height
  if (flood.count > count * 0.998) return { status: 'refused', reason: 'empty' }

  const patches = findPockets(image, distances, flood.region, local, holes)
  const nearColour = nearColourShare(image, backdrop, flood.region)
  const cut = cutOut(image, distances, flood.region, {
    reach,
    unclean: rippled !== null || backdrop.spread > 1
  })
  // Corners that were see-through before are no subject that stayed.
  if (visiblePixels(cut.image) < visiblePixels(image) * LEAST_LEFT)
    return { status: 'refused', reason: 'empty' }
  let doubt: RemovalDoubt | null = null
  if (backdrop.share < SURE_SHARE || backdrop.sides < 3 || backdrop.range > WIDEST_RANGE)
    doubt = 'uneven'
  else if (cut.faint > cut.outline * 0.12 || nearColour > MOST_NEAR) doubt = 'faint'
  else if (flood.shaded) doubt = 'shaded'
  return {
    status: 'done',
    image: cut.image,
    doubt,
    removed: flood.count / count,
    holes: patches > 0
  }
}
