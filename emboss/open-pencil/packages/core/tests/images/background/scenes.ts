/**
 * Pictures of a whole place, as real landscapes are: a sky over hills, a sea, a street out of
 * focus. There is no plain background in them, so the answer must be a refusal, and asking is only
 * just right. The others have one, in light that is easily taken for a scene. They were drawn before
 * the check for scenes was written, but for the patterned shirt, and none was used to set it.
 */
import { randomFrom, type RGB } from './draw'
import { across, down, flat, lamp, mix, type TestPicture } from './pictures'
import * as subjects from './subjects'

type Place = (x: number, y: number) => number
type Ground = (x: number, y: number) => RGB

const S = subjects.SHADOW_SHAPES

/** Smooth random values from 0 to 1 with finer and finer detail, `size` waves across. */
function rough(seed: number, size: number, octaves = 5): Place {
  const random = randomFrom(seed)
  const table = Array.from({ length: 4096 }, () => random())
  const at = (column: number, row: number) => table[(column * 57 + row * 131) & 4095]
  const wave = (x: number, y: number) => {
    const [column, row] = [Math.floor(x), Math.floor(y)]
    const [u, v] = [x - column, y - row].map((t) => t * t * (3 - 2 * t))
    const above = at(column, row) * (1 - u) + at(column + 1, row) * u
    const below = at(column, row + 1) * (1 - u) + at(column + 1, row + 1) * u
    return above * (1 - v) + below * v
  }
  return (x, y) => {
    let sum = 0
    let share = 0.5
    let scale = size
    for (let octave = 0; octave < octaves; octave++, scale *= 2, share /= 2)
      sum += wave(x * scale + octave * 7, y * scale + octave * 13) * share
    return sum / (1 - 2 ** -octaves)
  }
}

/** Layers from the back to the front; each covers what lies below its ridge. */
function ridges(sky: Ground, layers: readonly { ridge: Place; ground: Ground }[]): Ground {
  return (x, y) => {
    const front = layers.findLast(({ ridge }) => y > ridge(x, y))
    return (front?.ground ?? sky)(x, y)
  }
}

const textured = (from: RGB, to: RGB, texture: Place): Ground => {
  return (x, y) => mix(from, to, texture(x, y))
}
const ridge = (height: number, tall: number, seed: number, size = 3): Place => {
  const line = rough(seed, size)
  return (x) => height - tall * line(x, 0.5)
}

/** A clear sky over mountains, and both again in the lake below. */
const lake: Ground = (x, y) => {
  const shore = 0.56
  const above = ridges(down([90, 140, 200], [205, 220, 235]), [
    { ridge: ridge(0.5, 0.3, 5), ground: textured([70, 80, 100], [150, 155, 170], rough(6, 14)) },
    { ridge: ridge(0.58, 0.16, 8, 5), ground: textured([20, 40, 30], [60, 90, 50], rough(9, 30)) }
  ])
  if (y < shore) return above(x, y)
  const ripple = (rough(10, 24)(x * 0.3, y * 3) - 0.5) * 0.02
  return mix(above(x + ripple, 2 * shore - y), [30, 50, 70], 0.3)
}

/** Stars and a glow over a dark coast. */
const night: Ground = (x, y) => {
  const stars = rough(31, 220, 1)
  const sky = mix([12, 16, 40], [60, 70, 110], y * 1.2)
  const star = stars(x, y) > 0.93 ? 0.7 : 0
  const cliffs = ridges(
    () => mix(sky, [255, 250, 240], star),
    [{ ridge: ridge(0.86, 0.3, 33, 4), ground: textured([8, 8, 14], [50, 45, 50], rough(34, 25)) }]
  )
  return cliffs(x, y)
}

const cloudy: Ground = (x, y) => {
  const cloud = rough(41, 3)
  const sky = mix([80, 140, 215], [250, 250, 252], (cloud(x, y * 2) - 0.35) * 3)
  const field = ridges(
    () => sky,
    [
      {
        ridge: ridge(0.7, 0.08, 42),
        ground: textured([90, 130, 40], [190, 190, 80], rough(43, 40))
      }
    ]
  )
  return field(x, y)
}

const sunsetSea: Ground = (x, y) => {
  if (y < 0.5) return mix([90, 60, 110], [250, 160, 80], y * 2)
  const wave = rough(51, 30)(x * 0.4, y * 2.5)
  return mix(mix([190, 110, 80], [30, 30, 60], (y - 0.5) * 2), [255, 210, 150], (wave - 0.6) * 1.5)
}

/** Hills behind hills in the mist, each a little darker. */
const mist = ridges(
  down([225, 228, 232], [200, 206, 214]),
  [0.45, 0.58, 0.72, 0.86].map((height, index) => {
    const tone = 185 - index * 42
    return {
      ridge: ridge(height, 0.2, 61 + index),
      ground: textured(
        [tone - 14, tone - 6, tone],
        [tone + 6, tone + 12, tone + 16],
        rough(70 + index, 9)
      )
    }
  })
)

const dunes = ridges(
  down([70, 130, 200], [170, 200, 225]),
  [0.55, 0.75].map((height, index) => ({
    ridge: ridge(height, 0.25, 81 + index, 2),
    ground: textured(
      [190 - index * 40, 130 - index * 30, 80],
      [240, 190, 130],
      rough(83 + index, 8)
    )
  }))
)

/** A wall of shelves behind someone, a little out of focus. */
const shop: Ground = (x, y) => {
  const shelf = Math.sin(y * 30) * 0.5 + 0.5
  const goods = rough(91, 12, 3)(x, y)
  const colors = mix([60, 45, 40], [200, 160, 110], goods * 1.3 - 0.2)
  return mix(colors, [35, 30, 32], shelf ** 6)
}

const SCENES: readonly TestPicture[] = [
  { name: 'scene-lake', background: lake, width: 1200, height: 800, jpeg: 80 },
  { name: 'scene-night-coast', background: night, width: 1000, height: 1000, noise: 2, jpeg: 85 },
  { name: 'scene-clouds-field', background: cloudy, width: 1200, height: 800, jpeg: 85 },
  { name: 'scene-sunset-sea', background: sunsetSea, width: 1200, height: 800, jpeg: 85 },
  { name: 'scene-mist', background: mist, width: 1200, height: 800, noise: 1.5, jpeg: 85 },
  { name: 'scene-dunes', background: dunes, width: 1000, height: 1000, jpeg: 85 }
].map((one) => ({
  ...one,
  kind: 'a whole place',
  expected: 'refuse',
  scene: true,
  third: true,
  subject: () => undefined
}))

const person = subjects.person([60, 40, 30], [150, 60, 60], { strands: 40, seed: 12 })

/** Someone in a striped shirt that fills the bottom of the picture. */
const patterned: TestPicture['subject'] = (brush) => {
  person(brush)
  const colors: readonly RGB[] = [
    [230, 180, 40],
    [40, 90, 160],
    [120, 30, 60],
    [30, 130, 90]
  ]
  for (let stripe = 0; stripe < 14; stripe++) {
    const x = 16 + stripe * 5
    brush.fill(`M${x} 84h5v20h-5Z`, colors[stripe % colors.length])
  }
}

export const SCENE_PICTURES: readonly TestPicture[] = [
  ...SCENES,
  {
    name: 'scene-shop-person',
    kind: 'a whole place',
    width: 900,
    height: 900,
    expected: 'refuse',
    scene: true,
    third: true,
    subject: person,
    background: shop,
    jpeg: 85
  },
  {
    name: 'scene-clouds-person',
    kind: 'a whole place',
    width: 1000,
    height: 1000,
    expected: 'refuse',
    scene: true,
    third: true,
    subject: person,
    background: cloudy,
    jpeg: 90
  },
  {
    name: 'plain-sweep-bottle',
    kind: 'strong light from above',
    width: 1000,
    height: 1200,
    expected: 'do',
    third: true,
    subject: subjects.bottle([20, 60, 110], [80, 140, 200]),
    background: down([245, 245, 246], [175, 176, 180]),
    noise: 1.5,
    jpeg: 85
  },
  {
    name: 'plain-studio-person',
    kind: 'lamp behind, touches the edge',
    width: 1200,
    height: 1200,
    expected: 'do',
    third: true,
    subject: subjects.person([30, 22, 20], [230, 225, 215], { strands: 60, seed: 21 }),
    background: lamp([120, 135, 160], [60, 70, 90]),
    noise: 2,
    jpeg: 90
  },
  {
    name: 'plain-patterned-shirt',
    kind: 'touches the edge in many colours',
    width: 1000,
    height: 1000,
    expected: 'careful',
    third: true,
    subject: patterned,
    background: flat([226, 228, 230]),
    noise: 2,
    jpeg: 88
  },
  {
    name: 'plain-side-light-shoe',
    kind: 'strong light from the side, shadow',
    width: 1200,
    height: 900,
    expected: 'careful',
    third: true,
    subject: subjects.shoe([40, 110, 80], [110, 190, 150]),
    background: across([250, 236, 215], [180, 165, 145]),
    shadow: (brush) => brush.blurred(S.under, 0.4, 3),
    noise: 2,
    jpeg: 85
  },
  {
    name: 'plain-banner-photo',
    kind: 'touches two edges, grain',
    width: 1000,
    height: 1000,
    expected: 'careful',
    third: true,
    subject: subjects.banner,
    background: flat([190, 200, 205]),
    noise: 5,
    jpeg: 80
  },
  {
    name: 'plain-table-and-wall-mug',
    kind: 'two plain colours',
    width: 1000,
    height: 1000,
    expected: 'refuse',
    third: true,
    subject: subjects.mug([200, 60, 50], [240, 120, 100]),
    background: (_, y) => (y < 0.64 ? [214, 220, 224] : [178, 150, 120]),
    noise: 2,
    jpeg: 85
  }
]
