import { describe, expect, test } from 'bun:test'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

import { compact } from 'es-toolkit'

import { ACP_AGENTS } from '@open-pencil/core/constants'
import { populateAllFigPages, readFigFile } from '@open-pencil/core/io/formats/fig'
import { repoPath } from '@open-pencil/test-support/paths'

import { createAgentDiscovery } from '@/app/ai/agents/setup/discovery'
import { codingAgentSetupPrompt } from '@/app/ai/agents/setup/prompt'
import { mcpConnectionInstructions } from '@/app/automation/mcp/connect'
import { mcpServerSetupPrompt } from '@/app/automation/mcp/setup-prompt'

const ROOT = repoPath('.')

/** Upstream's packages, programs and sites: what following a setup text must never reach. */
const UPSTREAM: RegExp[] = [
  /\b(?:npm\s+(?:i|install|add|exec)|(?:bun|pnpm|yarn)\s+(?:add|i|install|dlx|x|global add)|npx|bunx)\b[^\n`]*open-?pencil/i,
  /"command":\s*"(?:npx|bunx|openpencil-mcp)/,
  /openpencil\.dev|github\.com\/open-pencil|npmjs\.com\/package\/@open-pencil/i,
  /download(?:ed)? (?:from|on) GitHub|GitHub (?:download|release)/i
]

function upstreamIn(text: string): string[] {
  return UPSTREAM.flatMap((pattern) => text.match(pattern)?.[0] ?? [])
}

/** The texts Emboss ships for a person or an agent to follow. */
function shippedFiles(): string[] {
  const under = (folder: string, extension: RegExp) =>
    readdirSync(join(ROOT, folder), { recursive: true, encoding: 'utf8' })
      .filter((name) => extension.test(name) && !/\.stories\./.test(name))
      .map((name) => join(folder, name))
  return [
    'README.md',
    ...under('skills', /\.md$/),
    ...under('src', /\.(?:ts|vue|md)$/),
    ...under('packages/vue/src/i18n', /\.(?:ts|json)$/)
  ]
}

/** Upstream's name in a text of the tour, apart from `.fig` data a reader never sees. */
const UPSTREAM_NAME = /open[ -]?pencil/i

/** Every name, text, and link in the tour, from whichever page it is on. */
async function tourTexts(): Promise<string[]> {
  const bytes = readFileSync(join(ROOT, 'public/demo.fig'))
  const graph = await readFigFile(new File([new Uint8Array(bytes)], 'demo.fig'))
  populateAllFigPages(graph)
  return compact([
    ...[...graph.getAllNodes()].flatMap((node) => [
      node.name,
      node.text,
      node.symbolDescription ?? '',
      ...node.symbolLinks.map((link) => link.uri),
      ...node.styleRuns.flatMap((run) => run.style.hyperlink?.value ?? [])
    ]),
    ...[...graph.variableCollections.values()].map((collection) => collection.name),
    ...[...graph.variables.values()].flatMap(({ name, description }) => [name, description])
  ])
}

describe('shipped setup texts', () => {
  test('name nothing of upstream in the tour', async () => {
    const texts = await tourTexts()
    expect(texts).not.toEqual([])
    const found = texts.filter((text) => UPSTREAM_NAME.test(text) || upstreamIn(text).length > 0)
    expect(found).toEqual([])
  })

  test('recognise an upstream install', () => {
    expect(upstreamIn('npm i -g @open-pencil/mcp@1.0.0')).not.toEqual([])
    expect(upstreamIn('bunx -p @open-pencil/mcp openpencil-mcp')).not.toEqual([])
    expect(upstreamIn('npx openpencil-mcp')).not.toEqual([])
  })

  test('install nothing from upstream in any file', () => {
    const found = shippedFiles().flatMap((file) =>
      upstreamIn(readFileSync(join(ROOT, file), 'utf8')).map((match) => `${file}: ${match}`)
    )
    expect(found).toEqual([])
  })

  test('install nothing from upstream in any generated prompt', () => {
    const prompts = [
      ...ACP_AGENTS.flatMap((agent) =>
        ['Windows', 'Macintosh'].map((platform) => codingAgentSetupPrompt(agent.id, platform))
      ),
      mcpServerSetupPrompt({ code: 'not-installed' }, null),
      mcpServerSetupPrompt({ code: 'outdated', detail: '0.1.0' }, '/emboss/app/mcp.mjs'),
      mcpConnectionInstructions('/emboss/app/mcp.mjs'),
      mcpConnectionInstructions(null, 'http://127.0.0.1:7600/mcp')
    ]
    for (const prompt of prompts) {
      expect(upstreamIn(prompt)).toEqual([])
      expect(prompt).not.toMatch(/@open-pencil\/|openpencil-(?:mcp|harness)/)
    }
  })

  test('offer no companion command or one-click install', async () => {
    const installBridge = async () => {
      throw new Error('Emboss installs no companion')
    }
    const discovery = createAgentDiscovery({
      enabled: true,
      lookup: async () => ({
        searchPath: '/bin',
        versions: {},
        executables: { npm: '/bin/npm', bun: '/bin/bun' }
      }),
      install: async () => undefined,
      installBridge,
      installHarness: installBridge
    })
    await discovery.refresh()
    expect(discovery.canvasBridgeCommand.value).toBe('')
    expect(discovery.harnessCommand.value).toBe('')
    expect(discovery.canvasBridgeInstallable.value).toBe(false)
    expect(discovery.harnessInstallable.value).toBe(false)
    await discovery.setupCanvasBridge()
    await discovery.setupHarness()
    expect(discovery.error.value).toBeNull()
  })
})
