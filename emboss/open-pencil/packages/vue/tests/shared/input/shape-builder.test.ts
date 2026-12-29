import { expect, test } from 'bun:test'

import { createEditor, type Editor } from '@open-pencil/core'

import { startShapeBuilderDrag } from '#vue/shared/input/shape-builder'
import type { DragState } from '#vue/shared/input/types'

test('a shape builder drag passes its points on, and Alt at the press subtracts', () => {
  const editor = createEditor()
  const calls: unknown[] = []
  const spied: Editor = {
    ...editor,
    shapeBuilderBegin: (x, y) => x < 100 && calls.push(['begin', x, y]) > 0,
    shapeBuilderDrag: (x, y) => void calls.push(['drag', x, y]),
    shapeBuilderEnd: (subtract) => calls.push(['end', subtract]) > 0
  }
  const drags: DragState[] = []
  const setDrag = (drag: DragState) => void drags.push(drag)
  expect(startShapeBuilderDrag(200, 5, true, spied, setDrag)).toBe(false)
  expect(startShapeBuilderDrag(5, 5, true, spied, setDrag)).toBe(true)
  const [drag] = drags
  if (drag.type !== 'vector-tool') throw new Error('No shape builder drag')
  drag.update({ cx: 9, cy: 8, sx: 0, sy: 0 })
  drag.commit()
  expect(calls).toEqual([
    ['begin', 5, 5],
    ['drag', 9, 8],
    ['end', true]
  ])
  editor.dispose()
})
