import {
  drawn,
  gaussianFrom,
  randomFrom,
  throughJPEG,
  type Brush,
  type Pixels,
  type RGB
} from './draw'
import * as subjects from './subjects'

/**
 * What the tool must answer: `do` it at once; `refuse` or ask, as the border is not even; or be
 * `careful`, which is either to ask first or to get it right.
 */
export type Expected = 'do' | 'refuse' | 'careful'

export interface TestPicture {
  name: string
  kind: string
  width: number
  height: number
  expected: Expected
  /** Kept aside: scored once at the end, never tuned on. */
  aside?: boolean
  /** Drawn after those were scored, for the one change they led to, and scored once after it. */
  second?: boolean
  /** The scenes and what is easily taken for one, scored once after the check for scenes. */
  third?: boolean
  /** Shows a whole place: asking first is only just right, it should be refused. */
  scene?: boolean
  subject: (brush: Brush) => void
  /** The background's colour at a place from 0 to 1 across and down. */
  background: (x: number, y: number) => RGB
  shadow?: (brush: Brush) => void
  /** Spread of the grain, of 255. */
  noise?: number
  /** Quality of the JPEG file it went through. */
  jpeg?: number
  seed?: number
}

export interface MadePicture {
  picture: Pixels
  /** The subject alone, with the opacity it was drawn with. */
  subject: Pixels
}

export const flat = (color: RGB) => () => color

export function mix(from: RGB, to: RGB, at: number): RGB {
  const t = Math.min(1, Math.max(0, at))
  return [
    from[0] + (to[0] - from[0]) * t,
    from[1] + (to[1] - from[1]) * t,
    from[2] + (to[2] - from[2]) * t
  ]
}

export const across = (from: RGB, to: RGB) => (x: number) => mix(from, to, x)
export const down = (from: RGB, to: RGB) => (_: number, y: number) => mix(from, to, y)
/** Lightest in the middle, as a lamp lights a wall. */
export const lamp = (middle: RGB, corner: RGB) => (x: number, y: number) =>
  mix(middle, corner, ((x - 0.5) ** 2 + (y - 0.45) ** 2) * 2)

/** Smooth random hills, as leaves or a room out of focus. */
function blobs(seed: number, count: number, colors: readonly RGB[]) {
  const random = randomFrom(seed)
  const spots = Array.from({ length: count }, () => ({
    x: random(),
    y: random(),
    size: 0.04 + random() * 0.12,
    color: colors[Math.floor(random() * colors.length)]
  }))
  return (x: number, y: number): RGB => {
    let color = colors[0]
    for (const spot of spots) {
      const near = Math.exp(-((x - spot.x) ** 2 + (y - spot.y) ** 2) / spot.size ** 2)
      color = mix(color, spot.color, near)
    }
    return color
  }
}

const FOREST: readonly RGB[] = [
  [60, 90, 50],
  [120, 160, 70],
  [30, 50, 35],
  [190, 200, 120],
  [90, 70, 50]
]
const ROOM: readonly RGB[] = [
  [170, 140, 110],
  [70, 60, 60],
  [220, 200, 170],
  [60, 90, 120],
  [140, 60, 50]
]

const S = subjects.SHADOW_SHAPES

export const PICTURES: readonly TestPicture[] = [
  {
    name: 'white-bottle',
    kind: 'white',
    width: 1000,
    height: 1000,
    expected: 'do',
    subject: subjects.bottle([20, 90, 70], [70, 170, 130]),
    background: flat([255, 255, 255])
  },
  {
    name: 'white-parcel-small',
    kind: 'white',
    width: 400,
    height: 400,
    expected: 'do',
    subject: subjects.parcel,
    background: flat([255, 255, 255])
  },
  {
    name: 'blue-shoe',
    kind: 'coloured',
    width: 1200,
    height: 900,
    expected: 'do',
    subject: subjects.shoe([200, 50, 40], [240, 120, 90]),
    background: flat([70, 130, 200])
  },
  {
    name: 'green-screen-person',
    kind: 'coloured, touches the edge',
    width: 1280,
    height: 960,
    expected: 'do',
    subject: subjects.person([50, 35, 30], [60, 70, 110], { strands: 60, seed: 3 }),
    background: flat([60, 190, 80]),
    jpeg: 90
  },
  {
    name: 'black-ball',
    kind: 'coloured',
    width: 800,
    height: 800,
    expected: 'do',
    subject: subjects.ball,
    background: flat([12, 12, 14])
  },
  {
    name: 'gradient-across-parcel',
    kind: 'slight gradient',
    width: 1000,
    height: 1000,
    expected: 'do',
    subject: subjects.parcel,
    background: across([225, 230, 240], [185, 195, 215])
  },
  {
    name: 'lamp-mug',
    kind: 'slight gradient',
    width: 1400,
    height: 1000,
    expected: 'do',
    subject: subjects.mug([40, 90, 150], [90, 150, 210]),
    background: lamp([248, 244, 236], [205, 198, 186])
  },
  {
    name: 'gradient-jpeg-12mp',
    kind: 'slight gradient, JPEG',
    width: 4000,
    height: 3000,
    expected: 'do',
    subject: subjects.shoe([50, 60, 80], [110, 120, 150]),
    background: down([240, 238, 234], [208, 204, 198]),
    noise: 2,
    jpeg: 85
  },
  {
    name: 'soft-shadow-bottle',
    kind: 'shadow',
    width: 1000,
    height: 1200,
    expected: 'do',
    subject: subjects.bottle([110, 40, 30], [190, 90, 60]),
    background: flat([246, 246, 246]),
    shadow: (brush) => brush.blurred(S.dropped, 0.28, 5)
  },
  {
    name: 'shadow-under-shoe',
    kind: 'shadow, JPEG',
    width: 1500,
    height: 1000,
    expected: 'do',
    subject: subjects.shoe([40, 110, 90], [90, 180, 150]),
    background: flat([250, 250, 250]),
    shadow: (brush) => brush.blurred(S.underShoe, 0.4, 2.5),
    jpeg: 88
  },
  {
    name: 'dark-contact-shadow',
    kind: 'hard shadow',
    width: 1000,
    height: 1000,
    expected: 'careful',
    subject: subjects.plate([200, 80, 60], [240, 140, 110], [255, 220, 200]),
    background: flat([235, 235, 235]),
    shadow: (brush) => brush.blurred(S.behindPlate, 0.7, 1.2)
  },
  {
    name: 'jpeg-50-bottle',
    kind: 'JPEG',
    width: 1000,
    height: 1000,
    expected: 'do',
    subject: subjects.bottle([30, 60, 130], [90, 130, 210]),
    background: flat([255, 255, 255]),
    jpeg: 50
  },
  {
    name: 'jpeg-30-shoe',
    kind: 'JPEG',
    width: 900,
    height: 700,
    expected: 'do',
    subject: subjects.shoe([200, 50, 40], [240, 120, 90]),
    background: flat([230, 236, 240]),
    jpeg: 30
  },
  {
    name: 'dark-hair-white',
    kind: 'hair',
    width: 1200,
    height: 1200,
    expected: 'do',
    subject: subjects.person([45, 30, 25], [150, 40, 60], { strands: 260, seed: 1 }),
    background: flat([255, 255, 255])
  },
  {
    name: 'fair-hair-blue',
    kind: 'hair, JPEG',
    width: 1600,
    height: 1600,
    expected: 'do',
    subject: subjects.person([215, 175, 105], [240, 240, 235], { strands: 260, seed: 2 }),
    background: flat([60, 90, 150]),
    jpeg: 92
  },
  {
    name: 'grain-mug',
    kind: 'grain',
    width: 1600,
    height: 1200,
    expected: 'do',
    subject: subjects.mug([180, 50, 60], [230, 110, 110]),
    background: flat([200, 205, 210]),
    noise: 5
  },
  {
    name: 'paper-plant',
    kind: 'grain, thin stems',
    width: 1200,
    height: 1200,
    expected: 'do',
    subject: subjects.plant,
    background: flat([238, 230, 214]),
    noise: 3
  },
  {
    name: 'thin-sketch',
    kind: 'thin lines',
    width: 1000,
    height: 1000,
    expected: 'do',
    subject: subjects.sketch,
    background: flat([252, 250, 245])
  },
  {
    name: 'ring-white',
    kind: 'hole',
    width: 1000,
    height: 1000,
    expected: 'do',
    subject: subjects.ring,
    background: flat([255, 255, 255])
  },
  {
    name: 'mug-handle-jpeg',
    kind: 'hole, JPEG',
    width: 2000,
    height: 2000,
    expected: 'do',
    subject: subjects.mug([40, 120, 110], [100, 190, 180]),
    background: flat([244, 242, 240]),
    jpeg: 85
  },
  {
    name: 'white-patches-on-white',
    kind: "background's colour inside",
    width: 1000,
    height: 1000,
    expected: 'do',
    subject: subjects.ball,
    background: flat([255, 255, 255])
  },
  {
    name: 'white-plate-on-white',
    kind: "background's colour",
    width: 1000,
    height: 1000,
    expected: 'careful',
    subject: subjects.plate([238, 238, 240], [252, 252, 252], [225, 225, 228]),
    background: flat([255, 255, 255])
  },
  {
    name: 'cream-plate-on-cream-jpeg',
    kind: "background's colour, JPEG",
    width: 1200,
    height: 1000,
    expected: 'careful',
    subject: subjects.plate([228, 218, 196], [240, 232, 214], [200, 185, 160]),
    background: flat([236, 228, 210]),
    jpeg: 80
  },
  {
    name: 'two-edges-banner',
    kind: 'touches two edges',
    width: 1000,
    height: 1000,
    expected: 'do',
    subject: subjects.banner,
    background: flat([235, 240, 245])
  },
  {
    name: 'plain-16mp',
    kind: 'white, large',
    width: 4000,
    height: 4000,
    expected: 'do',
    subject: subjects.plant,
    background: flat([255, 255, 255]),
    noise: 1
  },
  {
    name: 'clear-glass',
    kind: 'see-through object',
    width: 1000,
    height: 1000,
    expected: 'careful',
    subject: subjects.glass,
    background: flat([245, 245, 245])
  },
  {
    name: 'forest-person',
    kind: 'busy',
    width: 1500,
    height: 1000,
    expected: 'refuse',
    subject: subjects.person([50, 35, 30], [160, 60, 60], { strands: 80, seed: 5 }),
    background: blobs(11, 90, FOREST),
    noise: 3,
    jpeg: 90
  },
  {
    name: 'table-and-wall',
    kind: 'two plain halves',
    width: 1200,
    height: 900,
    expected: 'refuse',
    subject: subjects.mug([180, 50, 60], [230, 110, 110]),
    background: (_, y) => (y < 0.6 ? [226, 222, 214] : [120, 84, 56]),
    noise: 2
  },
  {
    name: 'striped-wall',
    kind: 'busy',
    width: 1000,
    height: 1000,
    expected: 'refuse',
    subject: subjects.bottle([20, 90, 70], [70, 170, 130]),
    background: (x) => (Math.floor(x * 16) % 2 ? [240, 220, 200] : [190, 90, 80])
  },
  {
    name: 'beach',
    kind: 'busy, plain sky',
    width: 1600,
    height: 1000,
    expected: 'refuse',
    subject: subjects.person([50, 35, 30], [230, 180, 60], { strands: 40, seed: 6 }),
    background: (x, y) => {
      if (y < 0.55) return mix([110, 160, 220], [200, 220, 240], y / 0.55)
      if (y < 0.7) return mix([40, 110, 140], [80, 150, 160], Math.sin(x * 40 + y * 90) / 2 + 0.5)
      return mix([225, 200, 150], [200, 170, 120], Math.sin(x * 130) * Math.sin(y * 170) + 0.5)
    },
    noise: 4,
    jpeg: 88
  },

  {
    name: 'aside-grain-shoe',
    kind: 'white, grain, JPEG',
    width: 1400,
    height: 1000,
    expected: 'do',
    aside: true,
    subject: subjects.shoe([60, 60, 66], [120, 120, 128]),
    background: flat([250, 250, 250]),
    noise: 3,
    jpeg: 80
  },
  {
    name: 'aside-teal-gradient',
    kind: 'slight gradient',
    width: 1000,
    height: 1300,
    expected: 'do',
    aside: true,
    subject: subjects.bottle([150, 60, 30], [230, 150, 80]),
    background: down([60, 150, 150], [90, 185, 180])
  },
  {
    name: 'aside-hair-grey',
    kind: 'hair, gradient',
    width: 1600,
    height: 1600,
    expected: 'do',
    aside: true,
    subject: subjects.person([120, 60, 30], [40, 80, 70], { strands: 220, seed: 9 }),
    background: lamp([222, 222, 226], [180, 180, 188]),
    noise: 1.5
  },
  {
    name: 'aside-tinted-shadow',
    kind: 'shadow',
    width: 1200,
    height: 1200,
    expected: 'do',
    aside: true,
    subject: subjects.mug([240, 190, 60], [255, 225, 130]),
    background: flat([170, 200, 225]),
    shadow: (brush) => brush.blurred(S.under, 0.35, 3)
  },
  {
    name: 'aside-grey-on-grey',
    kind: "background's colour",
    width: 900,
    height: 900,
    expected: 'careful',
    aside: true,
    subject: subjects.plate([176, 180, 184], [198, 202, 206], [150, 154, 160]),
    background: flat([190, 194, 198]),
    noise: 1
  },
  {
    name: 'aside-chain',
    kind: 'holes',
    width: 1000,
    height: 1000,
    expected: 'do',
    aside: true,
    subject: subjects.chain,
    background: flat([248, 246, 240])
  },
  {
    name: 'aside-large-bust',
    kind: 'touches the edge, JPEG',
    width: 3000,
    height: 3000,
    expected: 'do',
    aside: true,
    subject: subjects.person([30, 30, 34], [200, 120, 60], { strands: 120, seed: 12 }),
    background: flat([225, 215, 230]),
    noise: 2,
    jpeg: 82
  },
  {
    name: 'aside-room',
    kind: 'busy',
    width: 1200,
    height: 1200,
    expected: 'refuse',
    aside: true,
    subject: subjects.shoe([200, 50, 40], [240, 120, 90]),
    background: blobs(23, 60, ROOM),
    noise: 2
  }
]

/** Draws a test picture: its subject over its background and shadow, then grain, then JPEG. */
export function makePicture(definition: TestPicture): MadePicture {
  const { width, height, background, noise = 0 } = definition
  const subject = drawn(width, height, definition.subject)
  const shadow = definition.shadow && drawn(width, height, definition.shadow)
  const data = new Uint8ClampedArray(width * height * 4)
  const grain = gaussianFrom(definition.seed ?? 7)
  for (let y = 0, at = 0; y < height; y++) {
    for (let x = 0; x < width; x++, at += 4) {
      const color = background((x + 0.5) / width, (y + 0.5) / height)
      const light = shadow ? 1 - shadow.data[at + 3] / 255 : 1
      const alpha = subject.data[at + 3] / 255
      const speck = noise > 0 ? grain() * noise : 0
      for (let channel = 0; channel < 3; channel++) {
        data[at + channel] =
          subject.data[at + channel] * alpha +
          color[channel] * light * (1 - alpha) +
          speck +
          (noise > 0 ? grain() * noise * 0.4 : 0)
      }
      data[at + 3] = 255
    }
  }
  const plain = { data, width, height }
  return { picture: definition.jpeg ? throughJPEG(plain, definition.jpeg) : plain, subject }
}
