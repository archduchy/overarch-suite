import { describe, expect, test } from 'bun:test'
import { existsSync } from 'node:fs'

import { Glob } from 'bun'

import { repoPath } from '@open-pencil/test-support/paths'

/**
 * This copy of the app has no account, sends nothing about the person or their work, and never
 * updates itself. These are the ways back in: an address of the published app, a client for its
 * servers, a data collection library, or an updater.
 */
const FORBIDDEN = {
  'an OpenPencil address': /openpencil\.dev|github\.com\/open-pencil|open-pencil\.github\.io/i,
  'a Cloud or feedback client':
    /@open-pencil\/(?:cloud|feedback)\b|discoverCloudServer|OFFICIAL_CLOUD/,
  'data collection':
    /posthog|@sentry\/|mixpanel|@amplitude\/|google-analytics|googletagmanager|sendBeacon/i,
  'an updater': /plugin[-_]updater|createUpdaterArtifacts|updater:default|releases\/latest/i
}

/** Everything the web app, the desktop app, the CLI, and the MCP server are built from. */
const SOURCES = [
  'src/**/*',
  'packages/*/src/**/*',
  'packages/*/package.json',
  'vite/**/*',
  'pages/**/*',
  'public/**/*.{html,js,json}',
  'desktop/{src,capabilities,generated}/**/*.{rs,json}',
  'desktop/*.{json,toml}',
  'index.html',
  'vite.config.ts',
  'package.json'
]

/** The published server, its form client, the docs site, and test helpers. No app code imports them. */
const NOT_BUNDLED = /^packages\/(?:cloud|feedback|docs|test-support)\//

/** Files that never ship: tests, stories, examples, and guidance for contributors. */
const NOT_SHIPPED = /(?:^|\/)(?:node_modules|target|tests|examples)\/|\.(?:test|stories)\.ts$|\.md$/

/** A package's own `repository` field, which says where its code came from. */
const ORIGIN = /"url": "git\+https:\/\/github\.com\/open-pencil\/open-pencil\.git"/g

const TEXT = /\.(?:[cm]?[jt]sx?|vue|css|html|json|toml|rs|svg|frag|vert|glsl|txt)$/

async function shippedFiles(): Promise<string[]> {
  const files = new Set<string>()
  for (const source of SOURCES) {
    for await (const file of new Glob(source).scan({ cwd: repoPath() })) {
      const path = file.replaceAll('\\', '/')
      if (TEXT.test(path) && !NOT_BUNDLED.test(path) && !NOT_SHIPPED.test(path)) files.add(path)
    }
  }
  return [...files].toSorted()
}

async function waysBack(file: string): Promise<string[]> {
  const source = await Bun.file(repoPath(file)).text()
  const text = file.endsWith('package.json') ? source.replaceAll(ORIGIN, '') : source
  return Object.entries(FORBIDDEN).flatMap(([what, pattern]) => {
    const match = pattern.exec(text)
    return match ? [`${file}: ${what} (${match[0]})`] : []
  })
}

describe('private copy', () => {
  test('nothing the app is built from leads back to OpenPencil', async () => {
    const files = await shippedFiles()
    expect(files).toContain('src/main.ts')
    expect(files).toContain('packages/mcp/package.json')
    expect(files).toContain('desktop/tauri.conf.json')
    const found = await Promise.all(files.map(waysBack))
    expect(found.flat()).toEqual([])
  }, 60_000)

  test('the account, sharing, and data collection modules stay deleted', () => {
    const deleted = [
      'campaigns',
      'cloud',
      'cloud-portal',
      'donation',
      'feedback',
      'metrics',
      'reports',
      'telemetry',
      'shell/updater'
    ]
    expect(deleted.filter((name) => existsSync(repoPath('src/app', name)))).toEqual([])
  })
})
