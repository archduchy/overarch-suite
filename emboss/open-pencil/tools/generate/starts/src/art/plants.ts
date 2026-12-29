import type { DesignVariable, TreeNode } from '@open-pencil/design-jsx'

import type { Pen, Point } from '../kit/pen'

export interface PlantColors {
  leaf: DesignVariable
  leafDark: DesignVariable
  leafLight: DesignVariable
  pot: DesignVariable
  potDark: DesignVariable
  flower: DesignVariable
}

/** A pointed leaf from its stem at `base`, half of it in the shade. */
export function leaf(
  pen: Pen,
  name: string,
  base: Point,
  { angle, length, width }: { angle: number; length: number; width: number },
  [color, shade]: readonly [DesignVariable, DesignVariable]
): TreeNode[] {
  const turn = (angle * Math.PI) / 180
  const at = (along: number, across: number) => {
    const x = base[0] + along * Math.cos(turn) - across * Math.sin(turn)
    const y = base[1] + along * Math.sin(turn) + across * Math.cos(turn)
    return `${x.toFixed(2)} ${y.toFixed(2)}`
  }
  const side = (across: number) =>
    `M${at(0, 0)} C${at(length * 0.22, across)} ${at(length * 0.72, across * 0.85)} ${at(length, 0)}`
  const back = `C${at(length * 0.72, width * 0.6)} ${at(length * 0.22, width * 0.7)} ${at(0, 0)}`
  return [
    pen.path(name, `${side(-width * 0.7)} ${back} Z`, color),
    pen.path(`${name} shade`, `${side(width * 0.7)} Z`, shade)
  ]
}

/** A pot that narrows to its foot, `width` wide at the rim, with its rim's middle at `top`. */
export function pot(
  pen: Pen,
  [x, y]: Point,
  width: number,
  height: number,
  colors: PlantColors
): TreeNode[] {
  const half = width / 2
  const rim = height * 0.24
  const foot = half * 0.66
  return [
    pen.path(
      'Pot',
      `M${x - half * 0.9} ${y + rim} L${x + half * 0.9} ${y + rim} L${x + foot} ${y + height} L${x - foot} ${y + height} Z`,
      colors.pot
    ),
    pen.path(
      'Pot shade',
      `M${x + half * 0.3} ${y + rim} L${x + half * 0.9} ${y + rim} L${x + foot} ${y + height} L${x + foot * 0.4} ${y + height} Z`,
      colors.potDark
    ),
    pen.rect('Pot rim', [x - half, y], [width, rim], colors.pot, { rounded: 4 }),
    pen.rect('Pot rim shade', [x - half * 0.9, y + rim], [width * 0.9, rim * 0.3], colors.potDark)
  ]
}

/** The plants of the list, each in a square of 64. */
export function fern(pen: Pen, colors: PlantColors): TreeNode[] {
  const { leaf: green, leafDark, leafLight } = colors
  const stem: Point = [32, 41]
  return [
    ...leaf(pen, 'Left leaf', stem, { angle: -158, length: 24, width: 11 }, [leafLight, green]),
    ...leaf(pen, 'Right leaf', stem, { angle: -22, length: 24, width: 11 }, [leafLight, green]),
    ...leaf(pen, 'Upper left leaf', stem, { angle: -122, length: 30, width: 13 }, [
      green,
      leafDark
    ]),
    ...leaf(pen, 'Upper right leaf', stem, { angle: -58, length: 30, width: 13 }, [
      green,
      leafDark
    ]),
    ...leaf(pen, 'Middle leaf', stem, { angle: -90, length: 34, width: 14 }, [leafLight, green]),
    ...pot(pen, [32, 40], 24, 18, colors)
  ]
}

export function cactus(pen: Pen, colors: PlantColors): TreeNode[] {
  const { leaf: green, leafDark, flower } = colors
  return [
    pen.oval('Cactus', [32, 30], [30, 34], green),
    pen.path('Cactus shade', 'M36 13.6 C52 16 52 44 36 46.4 C43 40 43 20 36 13.6 Z', leafDark),
    pen.oval('Left petal', [27, 14], [10, 9], flower),
    pen.oval('Right petal', [37, 14], [10, 9], flower),
    pen.oval('Middle petal', [32, 11.5], [10, 11], flower),
    ...pot(pen, [32, 40], 28, 18, colors)
  ]
}

export function snakePlant(pen: Pen, colors: PlantColors): TreeNode[] {
  const { leaf: green, leafDark, leafLight } = colors
  const stem: Point = [32, 46]
  return [
    ...leaf(pen, 'Far left blade', [27, 46], { angle: -108, length: 30, width: 9 }, [
      leafLight,
      green
    ]),
    ...leaf(pen, 'Far right blade', [37, 46], { angle: -70, length: 28, width: 9 }, [
      leafLight,
      green
    ]),
    ...leaf(pen, 'Left blade', stem, { angle: -98, length: 40, width: 10 }, [green, leafDark]),
    ...leaf(pen, 'Right blade', [34, 46], { angle: -80, length: 36, width: 10 }, [green, leafDark]),
    ...pot(pen, [32, 40], 24, 18, colors)
  ]
}
