import { expect, test } from 'bun:test'

import type { SceneNode } from '@open-pencil/scene-graph'

import { styleFolderPaths, stylesByFolder } from '@/app/editor/styles/list'

const named = (...names: string[]) => names.map((name) => ({ name }) as SceneNode)

test('lists styles in no folder first, then each folder once, in the order of its styles', () => {
  const folders = stylesByFolder(named('Text/Body', 'Ink', 'Brand/Primary', 'Text/Title', 'Paper'))
  expect(folders.map(({ path, styles }) => [path, styles.map((style) => style.name)])).toEqual([
    ['', ['Ink', 'Paper']],
    ['Text', ['Text/Body', 'Text/Title']],
    ['Brand', ['Brand/Primary']]
  ])
})

test('names every folder a style can move into, with the folders around them', () => {
  expect(styleFolderPaths(named('Ink', 'Web/Dark/Text', 'Brand/Primary'))).toEqual([
    'Web',
    'Web/Dark',
    'Brand'
  ])
})
