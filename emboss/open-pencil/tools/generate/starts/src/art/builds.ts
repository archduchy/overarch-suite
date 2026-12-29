import type { DesignVariable, TreeNode } from '@open-pencil/design-jsx'

import type { Pen } from '../kit/pen'

export interface BuildColors {
  plain: DesignVariable
  plainDark: DesignVariable
  plainGround: DesignVariable
  plainDoor: DesignVariable
  divider: DesignVariable
  evening: DesignVariable
  sunset: DesignVariable
  sun: DesignVariable
  hill: DesignVariable
  ground: DesignVariable
  wall: DesignVariable
  wallDark: DesignVariable
  roof: DesignVariable
  roofDark: DesignVariable
  window: DesignVariable
  door: DesignVariable
}

/** The first try: a grey box with a door, alone on a grey field. */
function firstHouse(pen: Pen, c: BuildColors): TreeNode[] {
  return [
    pen.path('Grey field', 'M0 610 L560 610 L532 720 L0 720 Z', c.plainGround),
    pen.rect('Grey wall', [96, 452], [232, 172], c.plain),
    pen.rect('Grey wall shade', [272, 452], [56, 172], c.plainDark),
    pen.shape(
      'Grey roof',
      [
        [72, 456],
        [212, 356],
        [352, 456]
      ],
      c.plainDark
    ),
    pen.rect('Grey door', [180, 532], [56, 92], c.plainDoor),
    pen.rect('Grey window', [116, 492], [40, 40], c.plainDoor)
  ]
}

interface TowerSpot {
  name: string
  x: number
  top: number
  width: number
  roof: number
}

const BASE = 648

/** A round tower with a pointed roof, a flag, and lit windows. */
function tower(pen: Pen, spot: TowerSpot, c: BuildColors): TreeNode[] {
  const { name, x, top, width, roof } = spot
  const left = x - width / 2
  const right = x + width / 2
  const shadeFrom = left + width * 0.64
  const peak = top - roof
  return [
    pen.rect(`${name} wall`, [left, top], [width, BASE - top], c.wall),
    pen.rect(`${name} wall shade`, [shadeFrom, top], [right - shadeFrom, BASE - top], c.wallDark),
    pen.rect(`${name} flagpole`, [x - 2, peak - 34], [4, 44], c.door),
    pen.shape(
      `${name} flag`,
      [
        [x + 2, peak - 34],
        [x + 38, peak - 23],
        [x + 2, peak - 12]
      ],
      c.sun
    ),
    pen.shape(
      `${name} roof`,
      [
        [left - 14, top + 4],
        [x, peak],
        [right + 14, top + 4]
      ],
      c.roof
    ),
    pen.shape(
      `${name} roof shade`,
      [
        [shadeFrom, top + 4],
        [x, peak],
        [right + 14, top + 4]
      ],
      c.roofDark
    ),
    pen.rect(`${name} window`, [x - 11, top + 34], [22, 38], c.window, { rounded: 8 })
  ]
}

function battlement(pen: Pen, from: number, to: number, top: number, c: BuildColors): TreeNode[] {
  const count = Math.floor((to - from + 18) / 40)
  return Array.from({ length: count }, (_, index) =>
    pen.rect(`Battlement ${index + 1}`, [from + index * 40, top - 18], [22, 20], c.wall)
  )
}

/** What a hundred hours make of it: a castle on a hill in the evening sun. */
function castle(pen: Pen, c: BuildColors): TreeNode[] {
  return [
    pen.shape(
      'Evening',
      [
        [700, 0],
        [1280, 0],
        [1280, 720],
        [520, 720]
      ],
      c.evening
    ),
    pen.path('Sunset', 'M596 420 C800 350 1080 350 1280 410 L1280 720 L520 720 Z', c.sunset),
    pen.oval('Sun', [1030, 462], [264, 264], c.sun),
    pen.path(
      'Far hills',
      'M560 560 C700 480 860 520 960 550 C1080 490 1200 500 1280 540 L1280 720 L520 720 Z',
      c.hill
    ),
    ...tower(pen, { name: 'Left tower', x: 836, top: 478, width: 88, roof: 92 }, c),
    ...tower(pen, { name: 'Right tower', x: 1172, top: 466, width: 88, roof: 96 }, c),
    pen.rect('Main wall', [868, 516], [272, BASE - 516], c.wall),
    pen.rect('Main wall shade', [1048, 516], [92, BASE - 516], c.wallDark),
    ...battlement(pen, 886, 1124, 516, c),
    ...tower(pen, { name: 'Tall tower', x: 1004, top: 424, width: 112, roof: 112 }, c),
    pen.path('Gate', 'M968 650 L968 590 C968 542 1040 542 1040 590 L1040 650 Z', c.door),
    pen.rect('Left hall window', [900, 560], [24, 42], c.window, { rounded: 8 }),
    pen.rect('Right hall window', [1086, 560], [24, 42], c.window, { rounded: 8 }),
    pen.path('Ground', 'M536 660 C760 616 1100 620 1280 648 L1280 720 L520 720 Z', c.ground)
  ]
}

/** Both houses side by side with a slanted cut between them, 1280 by 720. */
export function beforeAndAfter(pen: Pen, colors: BuildColors): TreeNode[] {
  return [
    ...firstHouse(pen, colors),
    ...castle(pen, colors),
    pen.shape(
      'Cut',
      [
        [692, 0],
        [710, 0],
        [530, 720],
        [512, 720]
      ],
      colors.divider
    )
  ]
}
