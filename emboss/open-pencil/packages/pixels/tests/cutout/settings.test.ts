import { expect, test } from 'bun:test'

import { BLEED_RULES } from '#pixels/color/bleed'
import { FRINGE_RULES } from '#pixels/cutout/fringe'
import { MASK_RULES } from '#pixels/cutout/layer-mask'
import { QUICK_RULES } from '#pixels/cutout/quick-selection'
import { REFINE_RULES } from '#pixels/cutout/refine'
import { TRIM_RULES } from '#pixels/cutout/trim'
import { readSettings } from '#pixels/settings'

test('missing settings get their start value and survive being stored', () => {
  const read = readSettings(TRIM_RULES, { margin: 3 })
  expect(read).toEqual({
    version: 1,
    by: 'alpha',
    color: [255, 255, 255],
    tolerance: 0,
    margin: 3
  })
  const stored = JSON.stringify(read)
  expect(readSettings(TRIM_RULES, JSON.parse(stored))).toEqual(read)
  expect(readSettings(TRIM_RULES, { stranger: 1 })).not.toHaveProperty('stranger')
})

test('nonsense is refused', () => {
  const refused: [Parameters<typeof readSettings>[0], unknown][] = [
    [REFINE_RULES, null],
    [REFINE_RULES, []],
    [REFINE_RULES, 'smooth'],
    [REFINE_RULES, { version: 2 }],
    [REFINE_RULES, { smooth: Number.NaN }],
    [REFINE_RULES, { feather: Infinity }],
    [REFINE_RULES, { feather: 1e9 }],
    [REFINE_RULES, { shift: '3' }],
    [REFINE_RULES, { contrast: 1 }],
    [MASK_RULES, { density: -0.1 }],
    [MASK_RULES, { enabled: 1 }],
    [QUICK_RULES, { how: 'replace' }],
    [QUICK_RULES, { size: 0 }],
    [FRINGE_RULES, { width: 2.5 }],
    [BLEED_RULES, { distance: 0 }],
    [TRIM_RULES, { color: [0, 0] }],
    [TRIM_RULES, { color: [0, 0, 256] }],
    [TRIM_RULES, { color: [0, 0, 0.5] }]
  ]
  for (const [rules, value] of refused) expect(() => readSettings(rules, value)).toThrow(RangeError)
})
