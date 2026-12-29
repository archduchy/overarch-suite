import { expect, test } from 'bun:test'

import { effectScope } from 'vue'

import type { Fill } from '@open-pencil/scene-graph'

import { useOutlineWords, usePaintKindNames } from '@/app/editor/simple/kinds'

const paint = (type: Fill['type']): Fill => ({
  type,
  color: { r: 0, g: 0, b: 0, a: 1 },
  opacity: 1,
  visible: true
})

test('an outline goes by the kind of paint its picker names', () => {
  const scope = effectScope()
  scope.run(() => {
    const words = useOutlineWords()
    const names = usePaintKindNames().value
    expect(words(paint('IMAGE'))).toBe(names.picture)
    expect(words(paint('PATTERN'))).toBe(names.pattern)
    expect(words(paint('VIDEO'))).toBe(names.video)
    expect(words(paint('GRADIENT_RADIAL'))).toBe(names.gradient)
    // A color is what the row's button changes, as in a fill's row.
    expect(Object.values(names)).not.toContain(words(paint('SOLID')))
  })
  scope.stop()
})
