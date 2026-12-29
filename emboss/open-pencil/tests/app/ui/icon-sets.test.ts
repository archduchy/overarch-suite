import { expect, test } from 'bun:test'

import { Glob } from 'bun'

import { repoPath } from '@open-pencil/test-support/paths'

/** The app's icons come from one set, beside the AI providers' own logos. */
const SETS = new Set(['lucide', 'ai'])
/** An icon as a tag, as an import, and as the component a tag resolves to. */
const USES = [/<icon-([a-z0-9]+)-/g, /~icons\/([a-z0-9-]+)\//g, /\bIcon(Tabler)[A-Z]/g]

const setsIn = (text: string) =>
  USES.flatMap((use) => [...text.matchAll(use)].map((match) => match[1].toLowerCase()))

test('finds an icon however it is written', () => {
  expect(setsIn('<icon-tabler-line-height class="size-3" />')).toEqual(['tabler'])
  expect(setsIn("import IconLock from '~icons/tabler/lock'")).toEqual(['tabler'])
  expect(setsIn('<IconTablerLock />')).toEqual(['tabler'])
  expect(setsIn('<icon-lucide-lock />')).toEqual(['lucide'])
})

test('every icon in the interface is a Lucide icon', async () => {
  const files = ['src', 'packages/vue/src', 'packages/theme/src'].flatMap((root) =>
    [...new Glob(`${root}/**/*.{vue,ts,tsx,css}`).scanSync(repoPath('.'))].map((file) =>
      repoPath(file)
    )
  )
  const uses = await Promise.all(
    files.map(async (file) => ({ file, sets: setsIn(await Bun.file(file).text()) }))
  )
  const others = uses.filter(({ sets }) => sets.some((set) => !SETS.has(set)))
  const icons = uses.reduce((count, { sets }) => count + sets.length, 0)
  expect(others).toEqual([])
  expect(icons).toBeGreaterThan(500)
})

test('no other icon set is installed', async () => {
  const { dependencies, devDependencies } = await Bun.file(repoPath('package.json')).json()
  const installed = Object.keys({ ...dependencies, ...devDependencies })
  expect(installed.filter((name) => name.startsWith('@iconify-json/'))).toEqual([
    '@iconify-json/lucide'
  ])
})
