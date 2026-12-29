// A new build of Emboss's own window takes the place of one that is open.  node --test test/*.test.mjs
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { closeSync, constants, copyFileSync, existsSync, mkdirSync, mkdtempSync, openSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { setTimeout as sleep } from 'node:timers/promises'

import { clearOldWindow, placeWindow } from '../lib/place-window.mjs'

const root = mkdtempSync(join(tmpdir(), 'emboss place é-'))
const [made, target] = [join(root, 'made'), join(root, 'window')]
const old = `${target}-old`
after(() => rm(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 300 }))

const put = (files) => {
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(join(made, name, '..'), { recursive: true })
    writeFileSync(join(made, name), text)
  }
}
const read = (name) => readFileSync(join(target, name), 'utf8')
const list = (folder) => readdirSync(folder, { recursive: true }).filter((name) => statSync(join(folder, name)).isFile()).sort()

test('while the old one runs, only what changed is replaced, and the rest is cleared later', async () => {
  put({ 'resources/app/main.cjs': 'one', 'resources/app/gone.cjs': 'x', 'big.pak': 'same' })
  // Any program will do, and this one waits by itself.
  copyFileSync(process.execPath, join(made, 'Emboss.exe'))
  assert.equal(placeWindow(made, target), 4)
  assert.equal(placeWindow(made, target), 0)
  const running = spawn(join(target, 'Emboss.exe'), ['-e', 'setTimeout(() => {}, 60000)'], { cwd: root, windowsHide: true, stdio: 'ignore' })
  const ended = new Promise((done) => running.once('exit', done))
  try {
    await new Promise((done) => running.once('spawn', done))
    const kept = statSync(join(target, 'big.pak')).mtimeMs
    await rm(join(made, 'resources'), { recursive: true })
    put({ 'Emboss.exe': 'new program', 'resources/app/main.cjs': 'two', 'resources/app/preload.cjs': 'new' })
    assert.equal(placeWindow(made, target), 4)
    assert.deepEqual([read('Emboss.exe'), read('resources/app/main.cjs')], ['new program', 'two'])
    assert.deepEqual(list(target), list(made))
    assert.equal(statSync(join(target, 'big.pak')).mtimeMs, kept)
    assert.equal(running.exitCode, null, 'it goes on')
    assert.ok(existsSync(old), 'its file waits')
  } finally {
    running.kill()
    await ended
  }
  for (let i = 0; i < 50 && existsSync(old); i++) {
    clearOldWindow(target)
    await sleep(100)
  }
  assert.ok(!existsSync(old))
})

test('when a file cannot be replaced, the old window stays whole', () => {
  const before = Object.fromEntries(list(target).map((name) => [name, read(name)]))
  put({ 'Emboss.exe': 'newer', 'big.pak': 'other', 'extra.dll': 'x', 'resources/app/main.cjs': 'three' })
  // A folder where a file has to go.
  mkdirSync(join(target, 'extra.dll'))
  assert.throws(() => placeWindow(made, target), /Close Emboss, then build again/)
  assert.deepEqual(Object.fromEntries(list(target).map((name) => [name, read(name)])), before)
  assert.throws(() => placeWindow(join(root, 'nothing'), target), /not built whole/)
})

test('a file that virus protection took away or lets nobody read stops it, with nothing replaced', () => {
  const before = Object.fromEntries(list(target).map((name) => [name, read(name)]))
  const same = () => assert.deepEqual(Object.fromEntries(list(target).map((name) => [name, read(name)])), before)
  const count = list(made).length
  assert.throws(() => placeWindow(made, target, count + 1), /not built whole: \d+ files.*Virus protection/)
  same()
  // Held by another program that lets nobody read it.
  const held = openSync(join(made, 'big.pak'), constants.O_RDWR | 0x10000000)
  try {
    assert.throws(() => placeWindow(made, target, count), /big\.pak was made, but it is gone or cannot be read.*virus protection/)
  } finally {
    closeSync(held)
  }
  same()
})
