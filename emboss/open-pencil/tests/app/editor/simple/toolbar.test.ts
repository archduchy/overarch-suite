import { describe, expect, test } from 'bun:test'

import { simpleToolbarLayout } from '@/app/editor/simple/toolbar'
import type { ToolbarEntry } from '@/app/editor/toolbar/layout'

const SHORT: ToolbarEntry[][] = [
  ['SELECT'],
  ['FRAME'],
  ['RECTANGLE', 'ELLIPSE', 'LINE', 'ARROW', 'POLYGON', 'STAR'],
  ['TEXT']
]

describe('the simple toolbar', () => {
  test('has the four tools everyone needs', () => {
    expect(simpleToolbarLayout('SELECT')).toEqual({ groups: SHORT, hidden: [] })
    expect(simpleToolbarLayout('STAR').groups).toEqual(SHORT)
  })

  test('shows another tool while it is in use', () => {
    expect(simpleToolbarLayout('PEN').groups).toEqual([...SHORT, ['PEN']])
    expect(simpleToolbarLayout('HAND').groups).toEqual([...SHORT, ['HAND']])
  })

  test('does not jump when Space or Z picks a tool for a moment', () => {
    expect(simpleToolbarLayout('HAND', true).groups).toEqual(SHORT)
    expect(simpleToolbarLayout('PEN', true).groups).toEqual([...SHORT, ['PEN']])
  })

  test('hands out a layout of its own each time', () => {
    simpleToolbarLayout('SELECT').groups[0].push('PEN')
    expect(simpleToolbarLayout('SELECT').groups).toEqual(SHORT)
  })
})
