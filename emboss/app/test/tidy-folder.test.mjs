import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

import { removeFolder, tidyFolder } from '../lib/remove-folder.mjs'

/** A folder that another program works in, which Windows then refuses to remove, for `ms`. */
async function heldFolder(ms) {
  const folder = join(mkdtempSync(join(tmpdir(), 'emboss-held-')), 'held')
  mkdirSync(folder)
  writeFileSync(join(folder, 'file.txt'), 'x')
  const script = `process.stdout.write('in'); setTimeout(() => {}, ${ms})`
  const holder = spawn(process.execPath, ['-e', script], { cwd: folder, windowsHide: true })
  const ended = new Promise((done) => holder.once('exit', done))
  await new Promise((done) => holder.stdout.once('data', done))
  return { folder, ended }
}

const onWindows = { skip: process.platform === 'win32' ? false : 'only Windows keeps a folder in use' }

test('a folder in use is removed once it is let go', onWindows, async () => {
  const { folder, ended } = await heldFolder(600)
  removeFolder(folder, 20_000)
  assert.equal(existsSync(folder), false)
  await ended
})

test('a folder that stays in use is named, and nothing is thrown', onWindows, async () => {
  const { folder, ended } = await heldFolder(3000)
  const said = []
  assert.equal(tidyFolder(folder, (line) => said.push(line), 200), false)
  assert.equal(said.length, 1)
  assert.ok(said[0].startsWith(`${folder} could not be removed yet`))
  await ended
  removeFolder(folder, 20_000)
})

test('a folder that is not there is no trouble', () => {
  assert.equal(tidyFolder(join(tmpdir(), 'emboss-never-made')), true)
})
