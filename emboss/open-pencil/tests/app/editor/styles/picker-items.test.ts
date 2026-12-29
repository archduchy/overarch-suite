import { describe, expect, test } from 'bun:test'

import { stylePickerItems } from '@/app/editor/styles/picker-items'

describe('style picker items', () => {
  test('list unfoldered styles first, then folders and libraries under headings', () => {
    const items = stylePickerItems(
      [
        { id: '1', name: 'Brand/Primary' },
        { id: '2', name: 'Neutral' },
        { id: '3', name: 'Brand/Dark/Ink' }
      ],
      [{ id: '4', name: 'Core/Red', libraryName: 'Kit' }]
    )
    expect(items).toEqual([
      { value: '2', label: 'Neutral' },
      { value: '1', label: 'Primary', group: 'Brand' },
      { value: '3', label: 'Ink', group: 'Brand/Dark' },
      { value: '4', label: 'Red', group: 'Kit / Core' }
    ])
  })
})
