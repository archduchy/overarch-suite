import type { DesignVariable, TreeNode } from '@open-pencil/design-jsx'

import type { Pen, Point } from '../kit/pen'

export interface SupplyColors {
  metal: DesignVariable
  metalDark: DesignVariable
  brass: DesignVariable
  brassDark: DesignVariable
  flame: DesignVariable
  flameCore: DesignVariable
  red: DesignVariable
  redDark: DesignVariable
  green: DesignVariable
  greenDark: DesignVariable
  blue: DesignVariable
  blueDark: DesignVariable
  violet: DesignVariable
  violetDark: DesignVariable
  paper: DesignVariable
  paperDark: DesignVariable
  crust: DesignVariable
  crustDark: DesignVariable
  white: DesignVariable
}

/** A thing to carry, drawn on a sheet of 100 by 100. */
export type Supply = (pen: Pen, c: SupplyColors) => TreeNode[]

const lantern: Supply = (pen, c) => [
  pen.curve('Handle', 'M30 34 C30 4 70 4 70 34', 4, c.metal),
  pen.path('Cap', 'M34 32 C36 20 64 20 66 32 Z', c.brass),
  pen.rect('Top plate', [28, 30], [44, 7], c.brassDark, { rounded: 2 }),
  pen.rect('Glass', [32, 37], [36, 40], c.flame, { rounded: 4 }),
  pen.path(
    'Flame',
    'M50 42 C60 54 62 62 58 69 C54 75 46 75 42 69 C38 62 44 54 50 42 Z',
    c.flameCore
  ),
  pen.rect('Left bar', [32, 37], [5, 40], c.brass),
  pen.rect('Right bar', [63, 37], [5, 40], c.brassDark),
  pen.path('Base', 'M26 77 L74 77 L78 92 L22 92 Z', c.brass),
  pen.path('Base shade', 'M56 77 L74 77 L78 92 L58 92 Z', c.brassDark)
]

const apple: Supply = (pen, c) => [
  pen.path(
    'Apple',
    'M50 32 C62 22 86 28 86 54 C86 76 70 92 60 92 C55 92 53 89 50 89 C47 89 45 92 40 92 C30 92 14 76 14 54 C14 28 38 22 50 32 Z',
    c.red
  ),
  pen.path(
    'Apple shade',
    'M66 27 C78 28 86 38 86 54 C86 76 70 92 60 92 C57 92 55 91 53 90 C74 80 80 48 66 27 Z',
    c.redDark
  ),
  pen.curve('Stem', 'M50 33 C50 24 52 18 57 12', 4, c.crustDark),
  pen.path('Leaf', 'M54 24 C58 10 74 8 84 12 C80 24 66 30 54 24 Z', c.green)
]

const key: Supply = (pen, c) => [
  pen.path(
    'Shaft',
    'M42 50 L50 42 L86 78 L82 82 L76 82 L76 88 L70 88 L66 84 L66 78 L60 78 L58 72 Z',
    c.brass
  ),
  pen.oval('Head', [32, 32], [46, 46], c.brass),
  pen.path('Head shade', 'M48.3 15.7 C57 25 57 39 48.3 48.3 C39 57 25 57 15.7 48.3 Z', c.brassDark),
  pen.oval('Hole', [28, 28], [16, 16], c.metalDark)
]

const potion: Supply = (pen, c) => [
  pen.path(
    'Bottle',
    'M40 22 L60 22 L60 42 C76 48 86 60 86 72 C86 86 74 93 50 93 C26 93 14 86 14 72 C14 60 24 48 40 42 Z',
    c.white,
    { opacity: 0.35 }
  ),
  pen.path(
    'Drink',
    'M20 64 C36 58 64 70 80 64 C82 67 82 70 82 72 C82 84 70 89 50 89 C30 89 18 84 18 72 C18 70 18 67 20 64 Z',
    c.violet
  ),
  pen.path(
    'Drink shade',
    'M66 67 C72 67 76 66 80 64 C82 67 82 70 82 72 C82 82 73 87.5 58 88.8 C68 84 70 76 66 67 Z',
    c.violetDark
  ),
  pen.oval('Large bubble', [38, 76], [8, 8], c.white, { opacity: 0.7 }),
  pen.oval('Small bubble', [50, 81], [5, 5], c.white, { opacity: 0.7 }),
  pen.rect('Neck', [37, 18], [26, 7], c.white, { rounded: 2 }),
  pen.rect('Cork', [41, 6], [18, 13], c.crust, { rounded: 4 })
]

const mushroom: Supply = (pen, c) => [
  pen.path(
    'Stalk',
    'M38 52 L62 52 C60 66 66 78 68 88 C60 94 40 94 32 88 C34 78 40 66 38 52 Z',
    c.paper
  ),
  pen.path(
    'Stalk shade',
    'M54 52 L62 52 C60 66 66 78 68 88 C64 91 58 92.4 52 92.6 C58 80 56 66 54 52 Z',
    c.paperDark
  ),
  pen.path('Cap', 'M10 54 C10 26 30 10 50 10 C70 10 90 26 90 54 C76 62 24 62 10 54 Z', c.red),
  pen.path(
    'Cap shade',
    'M66 13.6 C80 20 90 34 90 54 C84 57.4 74 59 62 60 C76 48 76 28 66 13.6 Z',
    c.redDark
  ),
  pen.oval('Left dot', [30, 38], [13, 12], c.white),
  pen.oval('Top dot', [52, 24], [12, 10], c.white),
  pen.oval('Right dot', [66, 44], [12, 11], c.white),
  pen.oval('Low dot', [46, 50], [9, 7], c.white)
]

const fish: Supply = (pen, c) => [
  pen.path('Tail', 'M70 50 L94 30 C90 44 90 56 94 70 Z', c.blueDark),
  pen.path('Top fin', 'M38 30 C46 16 62 18 66 34 Z', c.blueDark),
  pen.path('Fish', 'M6 52 C18 28 54 22 78 50 C54 78 18 76 6 52 Z', c.blue),
  pen.path('Belly', 'M6 52 C28 62 56 62 78 50 C54 78 18 76 6 52 Z', c.white, { opacity: 0.45 }),
  pen.oval('Eye', [24, 46], [9, 9], c.white),
  pen.oval('Pupil', [23, 46], [5, 5], c.metalDark),
  pen.curve('Gill', 'M36 38 C42 46 42 56 37 64', 3, c.blueDark)
]

const map: Supply = (pen, c) => [
  pen.shape(
    'Left fold',
    [
      [10, 26],
      [36, 16],
      [36, 78],
      [10, 88]
    ],
    c.paper
  ),
  pen.shape(
    'Middle fold',
    [
      [36, 16],
      [64, 26],
      [64, 88],
      [36, 78]
    ],
    c.paperDark
  ),
  pen.shape(
    'Right fold',
    [
      [64, 26],
      [90, 16],
      [90, 78],
      [64, 88]
    ],
    c.paper
  ),
  pen.path('Lake', 'M66 34 C74 28 84 28 88 32 C86 44 76 48 67 46 Z', c.blue),
  pen.curve('Route', 'M18 74 C24 58 34 66 42 54 C50 42 58 60 74 62', 3.5, c.redDark, {
    dash: [6, 7]
  }),
  pen.oval('Goal', [76, 62], [11, 11], c.red),
  pen.oval('Goal middle', [76, 62], [4.5, 4.5], c.white)
]

const gem: Supply = (pen, c) => [
  pen.shape(
    'Gem',
    [
      [28, 20],
      [72, 20],
      [92, 44],
      [50, 90],
      [8, 44]
    ],
    c.green
  ),
  pen.shape(
    'Dark side',
    [
      [72, 20],
      [92, 44],
      [50, 90],
      [66, 44]
    ],
    c.greenDark
  ),
  pen.shape(
    'Top shine',
    [
      [28, 20],
      [50, 20],
      [34, 44],
      [8, 44]
    ],
    c.white,
    { opacity: 0.45 }
  ),
  pen.shape(
    'Left shine',
    [
      [8, 44],
      [34, 44],
      [50, 90]
    ],
    c.white,
    { opacity: 0.2 }
  )
]

const book: Supply = (pen, c) => [
  pen.rect('Back cover', [18, 14], [64, 76], c.violetDark, { rounded: 6 }),
  pen.rect('Pages', [24, 76], [58, 10], c.paper, { rounded: 2 }),
  pen.rect('Cover', [18, 12], [64, 66], c.violet, { rounded: 6 }),
  pen.rect('Spine', [18, 12], [11, 74], c.violetDark, { rounded: 4 }),
  pen.oval('Sun on the cover', [55, 42], [26, 26], c.brass),
  pen.oval('Moon on the cover', [61, 38], [20, 20], c.violet)
]

const bread: Supply = (pen, c) => [
  pen.path(
    'Loaf',
    'M8 58 C8 36 28 26 50 26 C72 26 92 36 92 58 C92 72 86 78 76 78 L24 78 C14 78 8 72 8 58 Z',
    c.crust
  ),
  pen.path(
    'Loaf shade',
    'M8 60 C24 70 76 70 92 60 C92 72 86 78 76 78 L24 78 C14 78 8 72 8 60 Z',
    c.crustDark
  ),
  pen.curve('Left cut', 'M30 36 C28 42 28 48 32 54', 5, c.paper),
  pen.curve('Middle cut', 'M50 33 C48 40 48 47 52 54', 5, c.paper),
  pen.curve('Right cut', 'M70 36 C68 42 68 48 72 54', 5, c.paper)
]

const rope: Supply = (pen, c) => {
  const turns: readonly Point[] = [
    [50, 34],
    [50, 48],
    [50, 62]
  ]
  return [
    pen.curve('Loose end', 'M80 62 C92 66 90 80 80 86', 9, c.paperDark),
    ...turns.map((middle, index) => pen.oval(`Turn ${index + 1}`, middle, [76, 40], c.paperDark)),
    pen.oval('Top turn', [50, 32], [76, 36], c.paper),
    pen.oval('Hole', [50, 32], [42, 16], c.crustDark)
  ]
}

const spyglass: Supply = (pen, c) => [
  pen.shape(
    'Wide tube',
    [
      [8, 62],
      [28, 88],
      [58, 62],
      [44, 44]
    ],
    c.crust
  ),
  pen.shape(
    'Wide tube shade',
    [
      [20, 77.6],
      [28, 88],
      [58, 62],
      [52, 54]
    ],
    c.crustDark
  ),
  pen.shape(
    'Middle tube',
    [
      [44, 46],
      [56, 60.6],
      [76, 43],
      [66, 30]
    ],
    c.brass
  ),
  pen.shape(
    'Middle tube shade',
    [
      [51, 54.4],
      [56, 60.6],
      [76, 43],
      [71.6, 37.4]
    ],
    c.brassDark
  ),
  pen.shape(
    'Eye tube',
    [
      [67, 31.4],
      [75, 41.6],
      [92, 26],
      [84, 16]
    ],
    c.metal
  ),
  pen.shape(
    'Lens ring',
    [
      [4, 60],
      [10, 54],
      [36, 86],
      [28, 92]
    ],
    c.brass
  ),
  pen.shape(
    'Eye ring',
    [
      [82, 13],
      [87, 9],
      [97, 22],
      [92, 27]
    ],
    c.brass
  )
]

export const SUPPLIES = {
  lantern,
  apple,
  key,
  potion,
  mushroom,
  fish,
  map,
  gem,
  book,
  bread,
  rope,
  spyglass
}
