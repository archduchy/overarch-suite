import { randomFrom, type Brush, type RGB } from './draw'

const oval = (x: number, y: number, rx: number, ry: number) =>
  `M${x - rx} ${y}A${rx} ${ry} 0 1 0 ${x + rx} ${y}A${rx} ${ry} 0 1 0 ${x - rx} ${y}Z`

const box = (x: number, y: number, width: number, height: number) =>
  `M${x} ${y}h${width}v${height}h${-width}Z`

type Draw = (brush: Brush) => void

/** A bottle with a label and a cap. */
export function bottle(glass: RGB, lit: RGB): Draw {
  return (brush) => {
    brush.lit('M42 22h16v12q12 6 12 18v34q0 4-4 4H34q-4 0-4-4V52q0-12 12-18Z', lit, glass)
    brush.fill(box(41, 12, 18, 11), [40, 42, 48])
    brush.fill(box(30, 56, 40, 20), [250, 236, 205])
    brush.fill(box(35, 61, 24, 3), [150, 40, 40])
    brush.fill(box(35, 67, 16, 2), [90, 90, 90])
  }
}

/** Two circles as one outline whose inner one turns the other way, so its middle stays clear. */
const HOOP =
  'M18 52A32 32 0 1 0 82 52A32 32 0 1 0 18 52ZM30 52A20 20 0 1 1 70 52A20 20 0 1 1 30 52Z'

export function mug(color: RGB, lit: RGB): Draw {
  return (brush) => {
    brush.line('M64 40q22-4 22 14t-22 18', color, 6)
    brush.lit('M24 26h42v52q0 8-8 8H32q-8 0-8-8Z', lit, color, 24, 66)
    brush.fill(oval(45, 26, 21, 5), [70, 45, 30])
    brush.fill(oval(40, 56, 7, 7), [250, 210, 90])
  }
}

/** A gold ring with a stone; the background shows through its middle. */
export const ring: Draw = (brush) => {
  brush.lit(HOOP, [250, 214, 120], [140, 90, 20])
  brush.fill('M44 22L50 8L56 22L50 27Z', [90, 170, 220])
}

/** Three rings in a row, each through the next. */
export const chain: Draw = (brush) => {
  for (const [x, color] of [
    [28, [60, 90, 170]],
    [50, [200, 70, 60]],
    [72, [60, 140, 90]]
  ] as const) {
    brush.line(oval(x, 50, 15, 20), color, 5)
  }
}

const shaded = ([r, g, b]: RGB): RGB => [r * 0.7, g * 0.7, b * 0.7]

/** Head and shoulders that leave the picture at the bottom, with loose hair. */
export function person(hair: RGB, shirt: RGB, options: { strands: number; seed: number }): Draw {
  return (brush) => {
    brush.lit('M12 104Q14 76 40 72h20Q86 76 88 104Z', shirt, shaded(shirt))
    brush.lit(box(43, 60, 14, 16), [225, 170, 140], [190, 130, 105], 40, 60)
    brush.fill(oval(50, 38, 22, 25), hair)
    brush.lit(oval(50, 44, 15, 20), [240, 190, 160], [205, 150, 120], 35, 65)
    brush.fill('M33 40Q36 20 50 21Q64 20 67 40Q58 28 50 30Q42 28 33 40Z', hair)
    for (const x of [44, 56]) brush.fill(oval(x, 43, 1.6, 1.6), [40, 35, 40])
    brush.line('M45 54Q50 57 55 54', [150, 70, 70], 1)
    const random = randomFrom(options.seed)
    for (let strand = 0; strand < options.strands; strand++) {
      const angle = Math.PI * (1.02 + random() * 0.96)
      const reach = 1 + random() * 0.35
      const x0 = 50 + Math.cos(angle) * 20
      const y0 = 38 + Math.sin(angle) * 23
      const x1 = 50 + Math.cos(angle + (random() - 0.5) * 0.3) * 23 * reach
      const y1 = 38 + Math.sin(angle) * 27 * reach
      const bend = (random() - 0.5) * 6
      brush.line(
        `M${x0} ${y0}Q${(x0 + x1) / 2 + bend} ${(y0 + y1) / 2} ${x1} ${y1}`,
        hair,
        0.12 + random() * 0.2
      )
    }
  }
}

export function shoe(color: RGB, lit: RGB): Draw {
  return (brush) => {
    brush.lit('M14 66Q16 44 30 42Q38 52 50 50Q70 62 84 64Q90 66 88 74H14Z', lit, color)
    brush.fill('M12 73H89q1 7-4 8H16q-5 0-4-8Z', [245, 243, 238])
    for (const x of [36, 43, 50]) brush.line(`M${x} 49l7-6`, [250, 250, 250], 1.3)
    brush.fill(oval(28, 60, 5, 5), [250, 190, 60])
  }
}

/** A pot plant on thin stems. */
export const plant: Draw = (brush) => {
  for (const [x, y] of [
    [20, 24],
    [36, 12],
    [52, 20],
    [68, 10],
    [82, 28]
  ]) {
    brush.line(`M50 70Q${(x + 50) / 2 + 3} 46 ${x} ${y}`, [70, 120, 60], 0.7)
    brush.lit(oval(x, y, 7, 4), [120, 190, 90], [40, 110, 60], x - 7, x + 7)
  }
  brush.lit('M34 68h32l-5 24H39Z', [215, 120, 80], [150, 70, 45], 34, 66)
}

/** A flat drawn picture, as an icon file has. */
export const parcel: Draw = (brush) => {
  brush.fill('M50 14L84 30V70L50 88L16 70V30Z', [222, 160, 90])
  brush.fill('M50 48L84 30V70L50 88Z', [186, 122, 60])
  brush.fill('M50 14L84 30L50 48L16 30Z', [240, 190, 125])
  brush.fill('M30 22L36 19L70 37V46L64 49V40Z', [90, 60, 40])
}

/** A plate in one colour, softly lit. */
export function plate(color: RGB, lit: RGB, rim: RGB): Draw {
  return (brush) => {
    brush.lit(oval(50, 50, 36, 34), lit, color)
    brush.line(oval(50, 50, 24, 22), rim, 0.8)
  }
}

/** A striped ball with patches of pure white. */
export const ball: Draw = (brush) => {
  brush.lit(oval(50, 50, 34, 34), [230, 60, 60], [150, 20, 40])
  brush.fill('M20 34Q50 50 80 34L83 44Q50 62 17 44Z', [255, 255, 255])
  brush.fill(oval(56, 70, 6, 6), [255, 255, 255])
}

/** Thin lines and dots only. */
export const sketch: Draw = (brush) => {
  brush.line('M14 70Q30 20 50 60T86 34', [30, 40, 90], 0.8)
  brush.line('M14 80H86', [30, 40, 90], 0.5)
  brush.line('M20 86L40 74L60 88L82 72', [200, 60, 60], 0.35)
  for (const x of [20, 36, 52, 68, 84]) brush.fill(oval(x, 24, 1.4, 1.4), [200, 60, 60])
}

/** A drinking glass: clear sides, a solid rim and coloured juice. */
export const glass: Draw = (brush) => {
  brush.fill('M30 16H70L65 88H35Z', [170, 190, 200], 0.25)
  brush.line('M30 16H70L65 88H35Z', [120, 140, 150], 1)
  brush.fill('M32 46H68L65 87H35Z', [240, 140, 30])
}

/** A picture hung so it leaves the frame at two sides. */
export const banner: Draw = (brush) => {
  brush.lit('M-2 30H70q10 0 10 12V104H46V62H-2Z', [90, 60, 160], [40, 30, 90], 0, 80)
  brush.fill(oval(62, 48, 8, 8), [250, 200, 70])
}

export const SHADOW_SHAPES = {
  under: oval(50, 90, 34, 4),
  dropped: 'M44 28h20v12q12 6 12 18v34q0 4-4 4H40q-4 0-4-4V58q0-12 8-18Z',
  behindPlate: oval(54, 56, 36, 34),
  underShoe: oval(50, 82, 40, 2.5)
} as const
