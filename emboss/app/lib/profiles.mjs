// What Emboss runs in, its own window or a browser, and the profile with its data there: recovery
// copies, version history, settings. Each has a folder of its own in the data folder; `browser.json`
// beside them names the one in use, which the launcher and Overarch read too. When another one is to be
// used, `carry-over.mjs` copies the data into a new folder. No old one is changed or deleted.
import { closeSync, existsSync, fsyncSync, openSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'

import { nameOf } from './browsers.mjs'
import { DATA_DIR, paths } from './config.mjs'
import { chromium } from './chromium.mjs'
import { firefox } from './firefox.mjs'
import { hurry } from './launcher.mjs'
import { isOwn, lastWindowPid } from './own-window.mjs'

const ENGINES = { chromium, firefox }
/** Every Emboss before 1.2.0 kept its data here, in Microsoft Edge's. */
const FIRST = 'edge-profile'
const PROFILE_NAME = /^([a-z0-9]+)-profile(-\d+)?$/
/** Another program, such as a virus scanner, has the file for a moment. */
const BUSY = new Set(['EPERM', 'EACCES', 'EBUSY'])
const BUSY_TRIES = 20
const BUSY_MS = 50

function patiently(work) {
  for (let tries = 1; ; tries++) {
    try {
      return work()
    } catch (error) {
      if (!BUSY.has(error.code) || tries >= BUSY_TRIES) throw error
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, BUSY_MS)
    }
  }
}

export const engine = (browser) => ENGINES[browser.engine]
export const folderOf = (browser) => join(DATA_DIR, browser.profile)

function readRecord(path) {
  try {
    const saved = JSON.parse(patiently(() => readFileSync(path, 'utf8')))
    if (Object.hasOwn(ENGINES, saved.engine) && PROFILE_NAME.test(saved.profile) && saved.exe) return saved
  } catch (error) {
    if (error.code !== 'ENOENT') console.error(`${path} could not be read: ${error.message}`)
  }
  return null
}

/** When anything in the profile was last written, from its files and those one folder down. */
function lastWritten(profile) {
  let latest = 0
  const look = (folder, isTop) => {
    for (const entry of readdirSync(folder, { withFileTypes: true })) {
      const path = join(folder, entry.name)
      try {
        latest = Math.max(latest, statSync(path).mtimeMs)
        if (isTop && entry.isDirectory()) look(path, false)
      } catch (error) {
        // Gone again, or in use.
        if (error.code !== 'ENOENT' && !BUSY.has(error.code)) throw error
      }
    }
  }
  look(join(DATA_DIR, profile), true)
  return latest
}

/**
 * Without a record, the profile written last has the newest work: one that was left behind is not
 * written any more. Its browser is the one the folder is named after.
 */
function newestProfile() {
  let found
  try {
    found = readdirSync(DATA_DIR, { withFileTypes: true })
  } catch (error) {
    if (error.code !== 'ENOENT') throw error
    return null
  }
  const [profile] = found
    .filter((entry) => entry.isDirectory() && PROFILE_NAME.test(entry.name))
    .map(({ name }) => ({ name, at: lastWritten(name) }))
    .sort((a, b) => b.at - a.at)
    .map(({ name }) => name)
  if (!profile) return null
  if (profile === FIRST) return { id: 'edge', name: 'Microsoft Edge', engine: 'chromium', exe: null, profile }
  const [, id] = PROFILE_NAME.exec(profile)
  const kind = existsSync(join(DATA_DIR, profile, 'Local State')) ? 'chromium' : 'firefox'
  return { id, name: nameOf(id), engine: kind, exe: null, profile }
}

/**
 * `{ id, name, engine, exe, profile }` of the browser in use, or null before the first start. Emboss's
 * own window also has `firstPlace`, where the browser before it had its window, and until it opened for
 * the first time `before`, the record of that browser.
 */
export const savedBrowser = () => readRecord(paths.browser) ?? readRecord(paths.browserCopy) ?? newestProfile()

/** Each in one step, since the launcher may be reading it, and on the disk before it counts. */
export function saveBrowser(browser) {
  for (const path of [paths.browserCopy, paths.browser]) {
    const temp = `${path}.new`
    const file = openSync(temp, 'w')
    try {
      writeFileSync(file, JSON.stringify(browser, null, 2))
      fsyncSync(file)
    } finally {
      closeSync(file)
    }
    patiently(() => renameSync(temp, path))
  }
}

/** Emboss's own window opened with this record, so nobody needs to go back to what was before. */
export function noteOpened({ profile }) {
  const saved = savedBrowser()
  if (!isOwn(saved) || saved.profile !== profile || !saved.before) return
  const { before, ...rest } = saved
  saveBrowser(rest)
}

/** A folder name no profile has yet, so that data brought along never lands on top of older data. */
export function freeProfile(id) {
  for (let number = 1; ; number++) {
    const name = `${id}-profile${number > 1 ? `-${number}` : ''}`
    if (!existsSync(join(DATA_DIR, name))) return name
  }
}

/**
 * Whether a browser, one just ending included, holds the profile: it keeps a file to itself. One built
 * on Chromium lets go of that a moment before its databases, so those are looked at as well.
 */
export function profileTaken(browser) {
  try {
    closeSync(openSync(join(folderOf(browser), engine(browser).lock), 'r+'))
  } catch (error) {
    if (error.code !== 'ENOENT') return true
  }
  return engine(browser).databases?.(folderOf(browser)).some(isOpen) ?? false
}

/** Windows gives no file a new name, not even its own, while a browser has it open. */
function isOpen(path) {
  try {
    renameSync(path, path)
    return false
  } catch (error) {
    return BUSY.has(error.code)
  }
}

/** Waits until no browser holds the profile, as one that was ended does for a while; false if one still does. */
export async function profileFree(browser, patience, stillNeeded = () => true) {
  if (!profileTaken(browser)) return true
  // Our own is named like the launcher, so only that one process is meant.
  const pid = isOwn(browser) ? lastWindowPid() : undefined
  if (pid !== null) hurry(browser.exe, pid)
  for (const deadline = Date.now() + patience; Date.now() < deadline && stillNeeded(); ) {
    await sleep(100)
    if (!profileTaken(browser)) return true
  }
  return false
}

/**
 * Has the browser forget the pages of a window that crashed or was ended. It would open them again
 * beside the one it is told to open, with or without a window, and there may be one editor only.
 * What it asks after a crash is switched off for the same reason. An open window's are left alone.
 */
export function forgetPages(browser) {
  if (profileTaken(browser)) return
  for (const name of engine(browser).pages) {
    try {
      rmSync(join(folderOf(browser), name), { recursive: true, force: true })
    } catch (error) {
      console.error(`The pages of the last window could not be forgotten: ${error.message}`)
    }
  }
}

/**
 * Makes the profile when there is none yet. Returns whether no window was ever opened with it, as
 * when Claude used Emboss before the person did: the browser remembers no size for the first one.
 */
export function prepareProfile(browser, { hidden }) {
  const isNew = !existsSync(folderOf(browser))
  engine(browser).prepare(folderOf(browser), { hidden })
  if (hidden) {
    if (isNew) writeFileSync(paths.noWindowYet, '')
    return isNew
  }
  const isFirst = isNew || existsSync(paths.noWindowYet)
  rmSync(paths.noWindowYet, { force: true })
  return isFirst
}
