import { describe, expect, test } from 'bun:test'

import { Glob } from 'bun'

import { ALL_TOOLS, OPEN_EDITOR_TOOLS } from '@open-pencil/core/tools'
import { repoPath } from '@open-pencil/test-support/paths'

/**
 * The app is called Emboss. Its old name stays in identifiers, packages, and file formats, but
 * nobody using the app, and no AI working in it, should read it. After a merge from another copy,
 * `tools-local/rebrand.mjs`, beside the copies, renames what came in.
 */
const OLD_NAME = /(?<![\w$])Open ?Pencil(?![\w$])/

/** Everything with text for people and AI: messages, pages, prompts, menus, tools, and errors. */
const SOURCES = [
  'index.html',
  'public/oauth/*.html',
  'vite/pwa.ts',
  'src/**/*.{ts,vue,json,md}',
  'packages/*/src/**/*.{ts,vue,json,md}',
  'packages/mcp/server.json',
  'desktop/generated/*.json',
  'desktop/tauri*.json',
  'desktop/Info.plist',
  'desktop/src/**/*.rs',
  'skills/**/*.md'
]

const NOT_SHOWN =
  /^packages\/(?:cloud|feedback|docs|test-support)\/|(?:^|\/)AGENTS\.md$|\.test\.ts$/

/** Where the old name is right: the credit the license asks for, and names other things look up. */
const ALLOWED = [
  /aboutCredit: 'Based on OpenPencil/,
  // Fonts by family name, one of them bundled under it.
  /OpenPencil (?:Section Title|Emoji Metrics|Interface)\b/,
  // A page name in saved files.
  /'OpenPencil library definitions'/,
  // The folder agents and the MCP server find each other in.
  /Application Support\/OpenPencil|OpenPencil\/mcp\.json|DIR_NAME_MACOS = 'OpenPencil'/,
  /join\(.*'OpenPencil'/,
  // A note beside a list for developers.
  /'kept in OpenPencil plugin data, which claims do not carry'/
]

/** The text without comments, which only developers read. */
function shownLines(path: string, source: string): string[] {
  if (!/\.(?:ts|vue|rs)$/.test(path)) return source.split(/\r?\n/)
  return source
    .replaceAll(/<!--[\s\S]*?-->|^\s*\/\*[\s\S]*?\*\//gm, (comment) =>
      comment.replaceAll(/[^\r\n]/g, '')
    )
    .split(/\r?\n/)
    .map((line) => line.replace(/(^|\s)\/\/.*$|\s\/\*.*\*\//, ''))
}

async function oldNames(path: string): Promise<string[]> {
  const lines = shownLines(path, await Bun.file(repoPath(path)).text())
  return lines.flatMap((line, index) =>
    OLD_NAME.test(line) && !ALLOWED.some((allowed) => allowed.test(line))
      ? [`${path}:${index + 1}: ${line.trim()}`]
      : []
  )
}

describe('brand name', () => {
  test('no text the app shows or gives an AI has the old name', async () => {
    const files = new Set<string>()
    for (const source of SOURCES) {
      for await (const file of new Glob(source).scan({ cwd: repoPath() })) {
        const path = file.replaceAll('\\', '/')
        if (!NOT_SHOWN.test(path)) files.add(path)
      }
    }
    expect(files).toContain('packages/vue/src/i18n/locales/ko/ai.json')
    expect(files).toContain('packages/mcp/src/instructions.ts')
    const found = await Promise.all([...files].toSorted().map(oldNames))
    expect(found.flat()).toEqual([])
  }, 60_000)

  test('the tools an AI reads have the new name', () => {
    expect(ALL_TOOLS.length).toBeGreaterThan(0)
    const described = [...ALL_TOOLS, ...OPEN_EDITOR_TOOLS].filter((tool) =>
      OLD_NAME.test(tool.description)
    )
    expect(described.map((tool) => tool.name)).toEqual([])
  })

  test('the app credits OpenPencil and its license', async () => {
    const settings = await Bun.file(repoPath('packages/vue/src/i18n/messages/settings.ts')).text()
    expect(settings).toContain('Based on OpenPencil, open-source software under the MIT License')
    const about = await Bun.file(
      repoPath('src/components/settings/general/AboutSection.vue')
    ).text()
    expect(about).toContain("import license from '/LICENSE?raw'")
    const license = await Bun.file(repoPath('LICENSE')).text()
    expect(license).toContain('Copyright (c) 2026 Danila Poyarkov and OpenPencil contributors')
  })
})
