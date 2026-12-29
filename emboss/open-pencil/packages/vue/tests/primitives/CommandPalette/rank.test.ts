import { expect, test } from 'bun:test'

import {
  useCommandPalette,
  type CommandPaletteItem
} from '@open-pencil/vue/primitives/CommandPalette'

const page: CommandPaletteItem = { id: 'page', label: 'Checkout' }
const groups = [
  {
    id: 'pages',
    items: [
      { id: 'go-to', label: 'Go to page', children: [page] },
      { id: 'save', label: 'Save' }
    ]
  }
]

test('a rank orders what a query finds, and gets what the palette found', () => {
  const asked: [string, string[]][] = []
  const palette = useCommandPalette({
    groups,
    rank: (query, matches) => {
      asked.push([query, matches.map(({ id }) => id)])
      return [{ id: 'best', label: 'Best match', items: [page] }]
    }
  })
  palette.searchTerm.value = ' save '
  expect(palette.filteredGroups.value.map(({ id }) => id)).toEqual(['best'])
  expect(asked).toEqual([['save', ['save']]])
})

test('a rank stays out of the untouched list and of a step', () => {
  const palette = useCommandPalette({ groups, rank: () => [] })
  expect(palette.filteredGroups.value).toEqual(groups)
  palette.select(groups[0].items[0])
  palette.searchTerm.value = 'check'
  expect(palette.filteredGroups.value.flatMap(({ items }) => items)).toEqual([page])
})

test('a rank that has no answer leaves the palette its own', () => {
  const palette = useCommandPalette({ groups, rank: () => null })
  palette.searchTerm.value = 'save'
  expect(palette.filteredGroups.value.map(({ id }) => id)).toEqual(['pages'])
})
