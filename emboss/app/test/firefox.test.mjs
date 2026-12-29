// Firefox asks whether to start in Troubleshoot Mode when Shift is down as it starts, and then opens
// no page: a person typing elsewhere stopped the data from moving. No test may press the person's
// keys, so a stand-in says whether Firefox would look at them.  node --test test/*.test.mjs
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, test } from 'node:test'
import { setTimeout as sleep } from 'node:timers/promises'

import { pretend } from './stand-in/programs.mjs'

const root = mkdtempSync(join(tmpdir(), 'emboss-firefox-'))
process.env.EMBOSS_DATA = root
delete process.env.MOZ_DISABLE_SAFE_MODE_KEY
delete process.env.EMBOSS_WINDOW_ARGS
delete process.env.EMBOSS_EDGE_ARGS
const { startHidden } = await import('../lib/hidden.mjs')
const { spawnWindow } = await import('../lib/window.mjs')

const browser = { id: 'firefox', name: 'Firefox', engine: 'firefox', exe: join(root, 'firefox.exe'), profile: 'firefox-profile' }
const URL_GIVEN = 'http://127.0.0.1:1/page'
const firefox = pretend(browser.exe, 'recorder.mjs')

before(() => {
  mkdirSync(join(root, 'run'))
  writeFileSync(join(root, 'browser.json'), JSON.stringify(browser))
})
// Not `rmSync`: in Node 24 it gives up at once on a folder that a program just ending still uses.
after(() => rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 }))

/** Whether it opened the page: with Shift held down it asks instead, unless told not to look. */
async function whatItDid() {
  for (let i = 0; i < 200; i++) {
    const [start] = firefox.starts()
    if (start) return start.looksAtKeys ? 'asked about Troubleshoot Mode' : `opened ${start.args.at(-1)}`
    await sleep(50)
  }
}

test('without a window it opens its page while the person holds Shift', async () => {
  const run = await startHidden(browser, () => URL_GIVEN)
  await run.ended
  assert.equal(await whatItDid(), `opened ${URL_GIVEN}`)
})

test('and so does the window', async () => {
  await spawnWindow(URL_GIVEN)
  assert.equal(await whatItDid(), `opened ${URL_GIVEN}`)
})
