import type { DesignVariable, TreeNode } from '@open-pencil/design-jsx'

import { turned, type Pen, type Point } from '../kit/pen'

export interface RegattaColors {
  paper: DesignVariable
  fold: DesignVariable
  crease: DesignVariable
  red: DesignVariable
  redDark: DesignVariable
  redCrease: DesignVariable
  farWater: DesignVariable
  water: DesignVariable
  nearWater: DesignVariable
}

interface Paper {
  light: DesignVariable
  fold: DesignVariable
  crease: DesignVariable
}

/** A folded paper boat: `middle` is where its hull meets the water, `size` one for 400 wide. */
function paperBoat(
  pen: Pen,
  name: string,
  middle: Point,
  size: number,
  degrees: number,
  paper: Paper
): TreeNode[] {
  const side = (part: string, points: readonly Point[], color: DesignVariable) =>
    pen.shape(
      `${name} ${part}`,
      turned(
        points.map(([x, y]): Point => [middle[0] + x * size, middle[1] + y * size]),
        degrees,
        middle
      ),
      color
    )
  return [
    side(
      'sail',
      [
        [0, -210],
        [96, -40],
        [-96, -40]
      ],
      paper.light
    ),
    side(
      'sail fold',
      [
        [0, -210],
        [96, -40],
        [0, -40]
      ],
      paper.fold
    ),
    side(
      'inside',
      [
        [-200, -96],
        [0, -40],
        [200, -96],
        [120, 40],
        [-120, 40]
      ],
      paper.crease
    ),
    side(
      'left hull',
      [
        [-200, -96],
        [0, 0],
        [0, 64],
        [-124, 64]
      ],
      paper.light
    ),
    side(
      'right hull',
      [
        [200, -96],
        [0, 0],
        [0, 64],
        [124, 64]
      ],
      paper.fold
    )
  ]
}

/** The river with two paper boats on it, 842 by 1191: the big one in front, one catching up. */
export function regatta(pen: Pen, c: RegattaColors): TreeNode[] {
  return [
    ...paperBoat(pen, 'Red boat', [262, 784], 0.44, -7, {
      light: c.red,
      fold: c.redDark,
      crease: c.redCrease
    }),
    pen.path(
      'Far water',
      'M0 790 C70 764 140 764 210 790 C280 816 350 816 420 790 C490 764 560 764 630 790 C700 816 780 816 842 786 L842 1191 L0 1191 Z',
      c.farWater
    ),
    ...paperBoat(pen, 'White boat', [590, 896], 1, 8, {
      light: c.paper,
      fold: c.fold,
      crease: c.crease
    }),
    pen.path(
      'Water',
      'M0 902 C84 938 168 938 252 908 C336 878 420 878 504 908 C588 938 672 938 756 908 C790 896 820 892 842 894 L842 1191 L0 1191 Z',
      c.water
    ),
    pen.path(
      'Near water',
      'M0 996 C70 970 140 970 210 996 C280 1022 350 1022 420 996 C490 970 560 970 630 996 C700 1022 780 1022 842 992 L842 1191 L0 1191 Z',
      c.nearWater
    )
  ]
}
