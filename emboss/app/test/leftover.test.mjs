// A Firefox without a window that its server left behind, holding Emboss's profile: real ones,
// which show nothing.  node --test test/*.test.mjs
import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { setTimeout as sleep } from 'node:timers/promises'

const root = mkdtempSync(join(tmpdir(), 'emboss left é-'))
process.env.EMBOSS_DATA = join(root, 'data')
mkdirSync(join(process.env.EMBOSS_DATA, 'run'), { recursive: true })
// All after that, since they read where the data is as they load.
const { installed } = await import('./real-browsers.mjs')
const { firefox } = await import('../lib/firefox.mjs')
const { endLeftover } = await import('../lib/hidden.mjs')
const { folderOf, prepareProfile, profileTaken } = await import('../lib/profiles.mjs')

const started = []
after(async () => {
  for (const { pid } of started) spawnSync('taskkill.exe', ['/T', '/F', '/PID', String(pid)], { windowsHide: true })
  await rm(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 300 })
})

async function leave(profile) {
  const browser = { id: 'firefox', name: 'Firefox', engine: 'firefox', exe: installed.firefox, profile }
  prepareProfile(browser, { hidden: true })
  const args = firefox.hiddenArguments(folderOf(browser), 'about:blank')
  started.push(spawn(browser.exe, args, { env: { ...process.env, ...firefox.environment }, windowsHide: true, stdio: 'ignore' }))
  for (let i = 0; i < 600 && !profileTaken(browser); i++) await sleep(100)
  assert.ok(profileTaken(browser), 'it runs')
  // Its second process has the work by then.
  await sleep(3_000)
  return browser
}

test('it is ended, and one on another profile is not', { skip: !installed.firefox && 'needs Firefox' }, async () => {
  const left = await leave('firefox-profile')
  // A name that begins the same.
  const other = await leave('firefox-profile-2')
  assert.equal(await endLeftover(left), true)
  assert.equal(profileTaken(left), false)
  assert.ok(profileTaken(other), 'the other goes on')
  assert.equal(await endLeftover({ ...other, engine: 'chromium' }), false)
  assert.ok(profileTaken(other), 'only for Firefox')
})
