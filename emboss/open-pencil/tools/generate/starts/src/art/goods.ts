import type { DesignVariable, TreeNode } from '@open-pencil/design-jsx'

import type { Pen, Point } from '../kit/pen'

/** The colors the shop's goods are painted in: each with the darker one of its shaded side. */
export interface GoodsColors {
  red: DesignVariable
  redDark: DesignVariable
  gold: DesignVariable
  goldDark: DesignVariable
  blue: DesignVariable
  blueDark: DesignVariable
  green: DesignVariable
  violet: DesignVariable
  violetDark: DesignVariable
  orange: DesignVariable
  white: DesignVariable
  grey: DesignVariable
  ink: DesignVariable
  wood: DesignVariable
  woodDark: DesignVariable
}

/** A thing for sale, drawn on a sheet of 200 by 150. */
export type Goods = (pen: Pen, c: GoodsColors) => TreeNode[]

function ground(pen: Pen, width: number, c: GoodsColors, y = 134): TreeNode {
  return pen.oval('Shadow', [100, y], [width, 9], c.ink, { opacity: 0.14 })
}

const crown: Goods = (pen, c) => [
  ground(pen, 116, c),
  pen.shape(
    'Crown',
    [
      [46, 50],
      [73, 80],
      [100, 34],
      [127, 80],
      [154, 50],
      [144, 116],
      [56, 116]
    ],
    c.gold
  ),
  pen.shape(
    'Crown shade',
    [
      [100, 34],
      [127, 80],
      [154, 50],
      [144, 116],
      [112, 116]
    ],
    c.goldDark
  ),
  pen.rect('Band', [52, 112], [96, 18], c.gold, { rounded: 6 }),
  pen.rect('Band shade', [112, 112], [36, 18], c.goldDark, { rounded: 6 }),
  pen.oval('Left pearl', [46, 47], [15, 15], c.red),
  pen.oval('Middle pearl', [100, 30], [17, 17], c.red),
  pen.oval('Right pearl', [154, 47], [15, 15], c.red),
  pen.oval('Left gem', [76, 121], [10, 10], c.blue),
  pen.oval('Middle gem', [100, 121], [12, 12], c.red),
  pen.oval('Right gem', [124, 121], [10, 10], c.blue)
]

const duck: Goods = (pen, c) => [
  ground(pen, 112, c),
  pen.path(
    'Body',
    'M50 88 C40 78 38 66 42 60 C54 72 68 76 84 74 C104 72 146 72 154 92 C160 114 138 132 104 132 C70 132 50 116 50 88 Z',
    c.gold
  ),
  pen.path(
    'Body shade',
    'M52 98 C62 118 120 124 156 98 C156 118 136 132 104 132 C74 132 56 118 52 98 Z',
    c.goldDark
  ),
  pen.path('Wing', 'M76 92 C92 82 112 86 118 98 C108 114 82 112 76 92 Z', c.goldDark),
  pen.oval('Head', [130, 54], [56, 56], c.gold),
  pen.path('Beak', 'M152 50 C164 44 176 50 178 57 C172 66 160 68 151 64 Z', c.orange),
  pen.oval('Eye', [138, 47], [9, 10], c.ink),
  pen.oval('Eye light', [140, 44.5], [3.5, 3.5], c.white)
]

const partyHat: Goods = (pen, c) => [
  ground(pen, 100, c),
  pen.path('Hat', 'M100 28 L142 124 C122 136 78 136 58 124 Z', c.violet),
  pen.path('Upper stripe', 'M88 55.4 L112 55.4 L120.2 74 C108 80 92 80 79.8 74 Z', c.gold),
  pen.path('Lower stripe', 'M71.2 93.8 L128.8 93.8 L136.7 112 C116 122 84 122 63.3 112 Z', c.gold),
  pen.path('Hat shade', 'M100 28 L142 124 C134 129 124 131.5 114 132.5 Z', c.violetDark, {
    opacity: 0.45
  }),
  pen.oval('Left tuft', [90, 24], [20, 20], c.red),
  pen.oval('Right tuft', [110, 24], [20, 20], c.redDark),
  pen.oval('Top tuft', [100, 17], [20, 20], c.red)
]

const balloon: Goods = (pen, c) => [
  ground(pen, 52, c),
  pen.curve('String', 'M100 104 C90 112 112 120 100 134', 3, c.ink),
  pen.path(
    'Balloon',
    'M100 100 C72 88 60 66 62 48 C64 26 80 12 100 12 C120 12 136 26 138 48 C140 66 128 88 100 100 Z',
    c.red
  ),
  pen.path(
    'Balloon shade',
    'M100 100 C124 82 128 40 108 12.6 C124 15 136 28 138 48 C140 66 128 88 100 100 Z',
    c.redDark
  ),
  pen.shape(
    'Knot',
    [
      [100, 97],
      [108, 107],
      [92, 107]
    ],
    c.redDark
  ),
  pen.path('Shine', 'M74 44 C76 34 82 27 89 24 C91 29 82 38 80 47 C79 51 74 50 74 44 Z', c.white)
]

const magnet: Goods = (pen, c) => [
  ground(pen, 104, c),
  pen.path(
    'Magnet',
    'M52 126 L52 70 C52 40 74 20 100 20 C126 20 148 40 148 70 L148 126 L120 126 L120 70 C120 56 111 48 100 48 C89 48 80 56 80 70 L80 126 Z',
    c.blue
  ),
  pen.path(
    'Magnet shade',
    'M112 21.6 C133 26 148 44 148 70 L148 126 L134 126 L134 70 C134 48 126 32 112 21.6 Z',
    c.blueDark
  ),
  pen.rect('Left tip', [52, 102], [28, 28], c.white, { rounded: 4 }),
  pen.rect('Right tip', [120, 102], [28, 28], c.white, { rounded: 4 }),
  pen.rect('Right tip shade', [134, 102], [14, 28], c.grey, { rounded: 4 })
]

const donut: Goods = (pen, c) => {
  const sprinkles: ReadonlyArray<readonly [string, DesignVariable]> = [
    ['M66 56 L72 48', c.white],
    ['M92 36 L101 38', c.gold],
    ['M126 48 L132 56', c.blue],
    ['M140 74 L139 83', c.white],
    ['M61 78 L63 87', c.blue],
    ['M80 102 L88 107', c.gold],
    ['M116 106 L124 101', c.white]
  ]
  return [
    ground(pen, 100, c),
    pen.oval('Dough', [100, 78], [112, 106], c.woodDark),
    pen.oval('Baked dough', [100, 74], [112, 104], c.wood),
    pen.path(
      'Icing',
      'M100 26 C132 26 152 46 152 72 C152 84 146 88 142 96 C136 106 128 100 120 108 C112 118 104 112 96 114 C84 118 80 108 70 106 C58 102 48 90 48 72 C48 46 68 26 100 26 Z',
      c.red
    ),
    pen.oval('Hole edge', [100, 73], [42, 38], c.redDark),
    pen.oval('Hole', [100, 75], [36, 31], c.ink),
    ...sprinkles.map(([d, color], index) => pen.curve(`Sprinkle ${index + 1}`, d, 5, color))
  ]
}

const jetpack: Goods = (pen, c) => [
  ground(pen, 60, c, 143),
  ...[70, 130].flatMap((x) => {
    const side = x < 100 ? 'Left' : 'Right'
    return [
      pen.path(
        `${side} flame`,
        `M${x - 13} 110 L${x + 13} 110 C${x + 14} 122 ${x + 5} 130 ${x} 140 C${x - 5} 130 ${x - 14} 122 ${x - 13} 110 Z`,
        c.orange
      ),
      pen.path(
        `${side} inner flame`,
        `M${x - 7} 110 L${x + 7} 110 C${x + 8} 118 ${x + 3} 122 ${x} 128 C${x - 3} 122 ${x - 8} 118 ${x - 7} 110 Z`,
        c.gold
      ),
      pen.shape(
        `${side} nozzle`,
        [
          [x - 11, 96],
          [x + 11, 96],
          [x + 18, 112],
          [x - 18, 112]
        ],
        c.ink
      ),
      pen.rect(`${side} tank`, [x - 22, 40], [44, 62], c.blue, { rounded: 12 }),
      pen.rect(`${side} tank shade`, [x + 6, 40], [16, 62], c.blueDark, { rounded: 12 }),
      pen.path(
        `${side} nose`,
        `M${x - 22} 50 C${x - 22} 30 ${x - 10} 18 ${x} 10 C${x + 10} 18 ${x + 22} 30 ${x + 22} 50 Z`,
        c.red
      ),
      pen.rect(`${side} stripe`, [x - 22, 78], [44, 9], c.white)
    ]
  }),
  pen.rect('Plate', [88, 52], [24, 38], c.grey, { rounded: 4 }),
  pen.oval('Light', [100, 71], [13, 13], c.red)
]

const topHat: Goods = (pen, c) => [
  ground(pen, 136, c),
  pen.oval('Brim', [100, 116], [140, 30], c.ink),
  pen.path('Hat', 'M58 34 C80 42 120 42 142 34 L134 114 C116 122 84 122 66 114 Z', c.violetDark),
  pen.path(
    'Hat shade',
    'M116 39 C126 38 136 36.4 142 34 L134 114 C129 116.4 122 118 114 119 Z',
    c.ink,
    {
      opacity: 0.35
    }
  ),
  pen.path('Ribbon', 'M63.6 90 C84 98 116 98 136.4 90 L134 114 C116 122 84 122 66 114 Z', c.red),
  pen.oval('Top', [100, 34], [84, 20], c.violet)
]

export const GOODS = { crown, duck, partyHat, balloon, magnet, donut, jetpack, topHat }

/** A coin, on a sheet of 40 by 40. */
export const coin: Goods = (pen, c) => [
  pen.oval('Edge', [20, 21], [36, 36], c.goldDark),
  pen.oval('Coin', [20, 19], [36, 34], c.gold),
  pen.oval('Rim', [20, 19], [24, 22], c.goldDark),
  pen.oval('Middle', [20, 20], [21, 19], c.gold)
]

/** An open chest full of coins, on a sheet of 480 by 380. */
export const treasure: Goods = (pen, c) => {
  const coins: readonly Point[] = [
    [132, 176],
    [348, 178],
    [176, 158],
    [304, 158],
    [218, 144],
    [262, 142],
    [154, 190],
    [328, 192],
    [198, 180],
    [282, 178],
    [240, 170]
  ]
  return [
    pen.oval('Shadow', [240, 346], [400, 26], c.ink, { opacity: 0.16 }),
    pen.path('Inside of the lid', 'M92 170 L104 76 C108 44 372 44 376 76 L388 170 Z', c.woodDark),
    pen.path(
      'Lid',
      'M78 104 C80 34 130 14 240 14 C350 14 400 34 402 104 L376 104 C374 66 350 58 240 58 C130 58 106 66 104 104 Z',
      c.wood
    ),
    pen.path(
      'Left lid band',
      'M136 27 C144 24 154 21.4 166 19.4 L172 62 C162 63.6 152 66 144 69 Z',
      c.gold
    ),
    pen.path(
      'Right lid band',
      'M344 27 C336 24 326 21.4 314 19.4 L308 62 C318 63.6 328 66 336 69 Z',
      c.goldDark
    ),
    pen.path('Pile', 'M96 214 C108 170 180 128 240 128 C300 128 372 170 384 214 Z', c.goldDark),
    ...coins.flatMap((middle, index) => [
      pen.oval(`Coin ${index + 1} edge`, [middle[0], middle[1] + 5], [54, 40], c.goldDark),
      pen.oval(`Coin ${index + 1}`, middle, [54, 38], c.gold)
    ]),
    pen.shape(
      'Ruby',
      [
        [222, 112],
        [258, 112],
        [270, 128],
        [240, 160],
        [210, 128]
      ],
      c.red
    ),
    pen.shape(
      'Ruby shade',
      [
        [258, 112],
        [270, 128],
        [240, 160],
        [246, 128]
      ],
      c.redDark
    ),
    pen.rect('Chest', [76, 206], [328, 136], c.wood, { rounded: 12 }),
    pen.rect('Plank gap', [76, 270], [328, 5], c.woodDark),
    pen.path('Chest shade', 'M320 206 L404 206 L404 342 L320 342 Z', c.woodDark, { opacity: 0.35 }),
    pen.rect('Rim', [66, 198], [348, 30], c.woodDark, { rounded: 8 }),
    pen.rect('Left band', [130, 198], [32, 144], c.gold),
    pen.rect('Right band', [318, 198], [32, 144], c.goldDark),
    pen.rect('Lock', [208, 206], [64, 72], c.gold, { rounded: 12 }),
    pen.oval('Keyhole', [240, 234], [18, 18], c.ink),
    pen.rect('Keyhole slot', [236, 238], [8, 20], c.ink, { rounded: 4 })
  ]
}
