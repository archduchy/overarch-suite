// Emboss.exe from before an update, which opens the window when it is told something it does not
// know: nothing may ask it such a thing. A stand-in writes down what it was asked.
import assert from 'node:assert/strict'
import { cpSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { setTimeout as sleep } from 'node:timers/promises'
import { fileURLToPath, pathToFileURL } from 'node:url'

import { pretend } from './stand-in/programs.mjs'

const root = mkdtempSync(join(tmpdir(), 'emboss-test-'))
const app = join(root, 'app')
cpSync(fileURLToPath(new URL('../lib', import.meta.url)), join(app, 'lib'), { recursive: true })
writeFileSync(join(app, 'config.json'), '{"appPort":4001,"mcpPort":4002}')
mkdirSync(join(root, 'data'))
delete process.env.EMBOSS_CONFIG
delete process.env.EMBOSS_BROWSERS
process.env.EMBOSS_DATA = join(root, 'data')
// No browser of this PC is found where they usually are.
for (const name of ['ProgramFiles', 'ProgramFiles(x86)', 'LOCALAPPDATA']) process.env[name] = join(root, 'none')
const load = (name) => import(pathToFileURL(join(app, 'lib', name)).href)
const { chooseBrowser } = await load('browsers.mjs')
const { hurry } = await load('launcher.mjs')
after(() => rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 }))

/** Puts an Emboss.exe in place that knows these options: a .NET program holds its texts as UTF-16. */
let launcher
const install = (...options) =>
  (launcher = pretend(join(app, 'Emboss.exe'), 'recorder.mjs', Buffer.from(options.join('\0'), 'utf16le')))

async function whatWasAsked(patience) {
  for (const end = Date.now() + patience; Date.now() < end; await sleep(50)) {
    const [start] = launcher.starts()
    if (start) return start.args[0]
  }
  return null
}

test('one that knows them is asked for the browsers, and to hurry one', async () => {
  install('--browsers', '--hurry')
  await assert.rejects(chooseBrowser(), /found no browser on this PC/)
  assert.equal(await whatWasAsked(10_000), '--browsers')
  hurry('C:\\x\\chrome.exe')
  assert.equal(await whatWasAsked(10_000), '--hurry')
})

test('one from before an update is asked neither, so that no window opens', async () => {
  install('--background', '--link-stdin')
  await assert.rejects(chooseBrowser(), /found no browser on this PC/)
  hurry('C:\\x\\chrome.exe')
  assert.equal(await whatWasAsked(2_000), null)
})
