import { describe, expect, test } from 'bun:test'

import { sidebarLimits } from '@/app/shell/layout-storage'

describe('sidebar limits', () => {
  test('keep a sidebar at least 240 px wide', () => {
    const { min, max } = sidebarLimits(1280, 16, 1)
    expect((min / 100) * 1280).toBe(240)
    expect(max).toBe(30)
  })

  test('take a larger share of a narrow window, leaving the canvas its 30%', () => {
    expect(sidebarLimits(600, 16, 1)).toEqual({ min: 35, max: 35 })
  })

  test('grow with the interface size', () => {
    expect(sidebarLimits(1920, 24, 1.5)).toEqual({ min: 18.75, max: 35 })
  })

  test('go by a share until the workspace is measured', () => {
    expect(sidebarLimits(0, 16, 1)).toEqual({ min: 10, max: 30 })
  })
})
