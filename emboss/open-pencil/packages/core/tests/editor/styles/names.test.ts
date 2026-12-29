import { describe, expect, test } from 'bun:test'

import { renamedLeaf } from '#core/editor/styles/names'

describe('renaming a style by its last part', () => {
  test('keeps its folder', () => {
    expect(renamedLeaf('Brand/Primary', 'Zed')).toBe('Brand/Zed')
    expect(renamedLeaf('Primary', 'Zed')).toBe('Zed')
  })

  test('takes a name with a slash as the full name', () => {
    expect(renamedLeaf('Brand/Primary', 'Brand/Zed')).toBe('Brand/Zed')
    expect(renamedLeaf('Brand/Primary', ' Other / Zed ')).toBe('Other/Zed')
  })

  test('changes nothing for an empty name', () => {
    expect(renamedLeaf('Brand/Primary', '  ')).toBe('')
  })
})
