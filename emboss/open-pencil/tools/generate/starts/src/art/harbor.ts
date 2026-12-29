import type { DesignVariable, TreeNode } from '@open-pencil/design-jsx'

import type { Pen, Point } from '../kit/pen'

export interface HarborColors {
  haze: DesignVariable
  dusk: DesignVariable
  hillFar: DesignVariable
  hillNear: DesignVariable
  sea: DesignVariable
  seaMiddle: DesignVariable
  seaNear: DesignVariable
  rock: DesignVariable
  rockLight: DesignVariable
  tower: DesignVariable
  towerShade: DesignVariable
  stripe: DesignVariable
  stripeShade: DesignVariable
  iron: DesignVariable
  light: DesignVariable
  lightCore: DesignVariable
  moon: DesignVariable
  moonShade: DesignVariable
  sail: DesignVariable
}

const LAMP: Point = [1484, 322]

/** Where the tower's left and right walls are at `y`; it narrows toward the top. */
function walls(y: number): readonly [number, number] {
  const share = (y - 396) / (884 - 396)
  return [LAMP[0] - 46 - 30 * share, LAMP[0] + 46 + 30 * share]
}

function towerBand(
  pen: Pen,
  name: string,
  from: number,
  to: number,
  colors: readonly [DesignVariable, DesignVariable]
) {
  const [topLeft, topRight] = walls(from)
  const [bottomLeft, bottomRight] = walls(to)
  const topMiddle = topLeft + (topRight - topLeft) * 0.62
  const bottomMiddle = bottomLeft + (bottomRight - bottomLeft) * 0.62
  return [
    pen.shape(
      name,
      [
        [topLeft, from],
        [topRight, from],
        [bottomRight, to],
        [bottomLeft, to]
      ],
      colors[0]
    ),
    pen.shape(
      `${name} shade`,
      [
        [topMiddle, from],
        [topRight, from],
        [bottomRight, to],
        [bottomMiddle, to]
      ],
      colors[1]
    )
  ]
}

/** The light that sweeps over the bay to the left, over the title: wide and faint, then bright. */
function beam(pen: Pen, c: HarborColors): TreeNode[] {
  const [x, y] = LAMP
  const ray = (name: string, top: number, bottom: number, opacity: number) =>
    pen.shape(
      name,
      [
        [x, y - 16],
        [0, top],
        [0, bottom],
        [x, y + 16]
      ],
      c.light,
      { opacity }
    )
  return [
    ray('Wide beam', 40, 700, 0.09),
    ray('Beam', 130, 590, 0.1),
    ray('Bright beam', 220, 470, 0.1)
  ]
}

function boat(pen: Pen, name: string, [x, y]: Point, size: number, c: HarborColors): TreeNode[] {
  const at = (dx: number, dy: number): Point => [x + dx * size, y + dy * size]
  return [
    pen.shape(`${name} hull`, [at(-30, 0), at(34, 0), at(22, 14), at(-20, 14)], c.rock),
    pen.shape(`${name} sail`, [at(4, -58), at(4, -5), at(-24, -5)], c.sail),
    pen.shape(`${name} jib`, [at(9, -46), at(9, -5), at(28, -5)], c.moonShade),
    pen.oval(`${name} lamp`, at(-22, -5), [7 * size, 7 * size], c.lightCore),
    pen.oval(`${name} glow`, at(-22, 26), [26 * size, 4 * size], c.light, { opacity: 0.5 })
  ]
}

const STARS: ReadonlyArray<readonly [x: number, y: number, size: number]> = [
  [212, 96, 4],
  [448, 60, 5],
  [690, 128, 4],
  [878, 70, 6],
  [1010, 196, 4],
  [1130, 92, 5],
  [1262, 168, 4],
  [1370, 64, 5],
  [1602, 98, 4],
  [1660, 300, 4],
  [1840, 336, 5],
  [1764, 452, 4],
  [1310, 330, 4],
  [1880, 92, 4]
]

function sky(pen: Pen, c: HarborColors): TreeNode[] {
  return [
    pen.path('Dusk', 'M0 470 C480 400 1300 520 1920 430 L1920 840 L0 840 Z', c.dusk),
    pen.path('Haze', 'M0 640 C520 560 1240 690 1920 600 L1920 840 L0 840 Z', c.haze),
    ...STARS.map(([x, y, size], index) =>
      pen.oval(`Light ${index + 1}`, [x, y], [size, size], c.moon)
    ),
    pen.oval('Moon', [1744, 188], [128, 128], c.moon),
    pen.oval('Large crater', [1722, 168], [30, 28], c.moonShade),
    pen.oval('Small crater', [1768, 206], [20, 18], c.moonShade),
    pen.oval('Tiny crater', [1728, 220], [12, 10], c.moonShade),
    pen.path(
      'Far hills',
      'M0 760 C160 690 300 700 440 748 C600 680 780 690 940 760 C1080 720 1180 730 1300 772 L1920 740 L1920 850 L0 850 Z',
      c.hillFar
    ),
    pen.path(
      'Near hills',
      'M0 800 C200 750 380 770 560 806 C700 780 820 790 960 822 L1920 822 L1920 850 L0 850 Z',
      c.hillNear
    )
  ]
}

function lighthouse(pen: Pen, c: HarborColors): TreeNode[] {
  const [x] = LAMP
  const white = [c.tower, c.towerShade] as const
  const red = [c.stripe, c.stripeShade] as const
  return [
    pen.oval('Wide glow', LAMP, [420, 420], c.light, { opacity: 0.1 }),
    pen.oval('Glow', LAMP, [250, 250], c.light, { opacity: 0.16 }),
    ...towerBand(pen, 'Top of the tower', 396, 500, white),
    ...towerBand(pen, 'Upper stripe', 500, 596, red),
    ...towerBand(pen, 'Middle of the tower', 596, 700, white),
    ...towerBand(pen, 'Lower stripe', 700, 796, red),
    ...towerBand(pen, 'Foot of the tower', 796, 890, white),
    pen.rect('Upper window', [x - 24, 430], [20, 38], c.lightCore, { rounded: 8 }),
    pen.rect('Lower window', [x - 26, 628], [22, 42], c.lightCore, { rounded: 8 }),
    pen.rect('Balcony', [x - 68, 382], [136, 16], c.iron, { rounded: 4 }),
    pen.rect('Lamp room', [x - 38, 280], [76, 90], c.light),
    pen.oval('Lamp', LAMP, [44, 60], c.lightCore),
    pen.rect('Left bar', [x - 40, 280], [6, 90], c.iron),
    pen.rect('Right bar', [x + 34, 280], [6, 90], c.iron),
    pen.rect('Rail', [x - 62, 362], [124, 6], c.iron, { rounded: 2 }),
    pen.rect('Left post', [x - 62, 362], [6, 24], c.iron),
    pen.rect('Right post', [x + 56, 362], [6, 24], c.iron),
    pen.path('Roof', `M${x - 54} 284 C${x - 44} 236 ${x + 44} 236 ${x + 54} 284 Z`, c.stripe),
    pen.path(
      'Roof shade',
      `M${x + 12} 248.5 C${x + 34} 252 ${x + 48} 264 ${x + 54} 284 L${x + 16} 284 Z`,
      c.stripeShade
    ),
    pen.rect('Rod', [x - 3, 218], [6, 34], c.iron, { rounded: 2 }),
    pen.oval('Knob', [x, 218], [14, 14], c.iron)
  ]
}

/** The keeper's house beside the tower, with somebody home. */
function house(pen: Pen, c: HarborColors): TreeNode[] {
  return [
    pen.rect('House', [1582, 790], [170, 100], c.tower),
    pen.rect('House shade', [1690, 790], [62, 100], c.towerShade),
    pen.rect('Chimney', [1700, 712], [22, 50], c.stripeShade),
    pen.shape(
      'House roof',
      [
        [1566, 794],
        [1604, 732],
        [1730, 732],
        [1768, 794]
      ],
      c.stripe
    ),
    pen.rect('Left window', [1604, 814], [30, 34], c.lightCore, { rounded: 4 }),
    pen.rect('Right window', [1650, 814], [30, 34], c.lightCore, { rounded: 4 }),
    pen.rect('Door', [1706, 822], [30, 68], c.iron, { rounded: 4 })
  ]
}

function sea(pen: Pen, c: HarborColors): TreeNode[] {
  const glints: ReadonlyArray<readonly [Point, number, number]> = [
    [[1400, 948], 190, 0.55],
    [[1350, 978], 130, 0.42],
    [[1424, 1008], 220, 0.32],
    [[1330, 1040], 120, 0.22],
    [[1640, 1036], 90, 0.25]
  ]
  return [
    pen.rect('Sea', [0, 836], [1920, 244], c.sea),
    ...boat(pen, 'Far boat', [930, 852], 0.8, c),
    ...boat(pen, 'Middle boat', [1130, 878], 1.15, c),
    pen.path(
      'Middle waves',
      'M0 908 C160 890 300 926 480 908 C660 890 820 926 1000 908 C1180 890 1340 926 1520 908 C1700 890 1800 920 1920 906 L1920 1080 L0 1080 Z',
      c.seaMiddle
    ),
    pen.path(
      'Island',
      'M1180 944 C1236 896 1330 892 1376 878 C1440 860 1560 884 1660 876 C1770 868 1850 900 1920 892 L1920 992 C1700 968 1420 984 1180 944 Z',
      c.rock
    ),
    pen.path(
      'Island light',
      'M1262 912 C1330 892 1360 884 1384 877 C1450 862 1560 886 1660 877 C1690 874 1730 878 1764 884 C1600 902 1420 890 1262 912 Z',
      c.rockLight
    ),
    pen.path(
      'Near waves',
      'M0 984 C200 962 380 1004 600 982 C820 962 1000 1004 1220 984 C1440 964 1640 1006 1920 978 L1920 1080 L0 1080 Z',
      c.seaNear
    ),
    ...glints.map(([middle, width, opacity], index) =>
      pen.oval(`Glint ${index + 1}`, middle, [width, 6], c.light, { opacity })
    )
  ]
}

/** A bay at night, 1920 by 1080: the lamp of the lighthouse shows the way home. */
export function harbor(pen: Pen, colors: HarborColors): TreeNode[] {
  return [
    ...sky(pen, colors),
    ...beam(pen, colors),
    ...sea(pen, colors),
    ...house(pen, colors),
    ...lighthouse(pen, colors)
  ]
}
