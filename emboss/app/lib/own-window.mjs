// Emboss's own window: a program with a Chromium of its own inside, so that Emboss needs no browser on
// this PC. `build.mjs` puts it in `window/`. It takes a profile as any browser built on Chromium does,
// and so it is one for the rest of these files, with the id 'window'.
import { spawn } from 'node:child_process'
import { existsSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'

import { APP_DIR, config, DATA_DIR, ORIGIN, paths } from './config.mjs'
import { WindowFailed } from './errors.mjs'
import { launcherPath } from './launcher.mjs'

/** No browser on the PC gets this one (`describeBrowser`). */
export const OWN_ID = 'window'
export const isOwn = (browser) => browser?.id === OWN_ID
/** Trials name another folder. */
export const ownProgram = () => join(process.env.EMBOSS_WINDOW ?? join(APP_DIR, 'window'), 'Emboss.exe')

/** A second start of Chromium on a profile in use ends by itself with this, and shows nothing. */
export const PROFILE_IN_USE = 21
/** How long it may take until its page is there. */
const READY_MS = Number(process.env.EMBOSS_READY_MS) || 45_000
/** After it could not start, a browser is used for a day, and for good after some of those days. */
const AGAIN_MS = 24 * 60 * 60_000
const MAX_FAILURES = 3
/** How long one that was ended may hold the profile. */
const PROFILE_MS = 15_000

/** Another version of the program gets its own tries. */
function editionOf(exe) {
  try {
    const { size, mtimeMs } = statSync(exe)
    return `${size}-${Math.round(mtimeMs)}`
  } catch (error) {
    if (error.code !== 'ENOENT') throw error
    return null
  }
}

/** `{ edition, failures, at, reason }` of the last time it could not start, or null. */
export function lastFailure() {
  try {
    return JSON.parse(readFileSync(paths.windowFailed, 'utf8'))
  } catch (error) {
    if (error.code !== 'ENOENT') console.error(`The note about the window could not be read: ${error.message}`)
    return null
  }
}

function rememberFailure({ exe }, reason) {
  const edition = editionOf(exe)
  const last = lastFailure()
  const failures = last?.edition === edition ? last.failures + 1 : 1
  writeFileSync(paths.windowFailed, JSON.stringify({ edition, failures, at: Date.now(), reason }))
}

function isTrusted(exe) {
  const last = lastFailure()
  if (!last || last.edition !== editionOf(exe)) return true
  return last.failures < MAX_FAILURES && Math.abs(Date.now() - last.at) > AGAIN_MS
}

/**
 * What the rest needs to know of the program at `exe`, or null when it is missing or could not start
 * lately. That does not count with `evenIfFailed`, for when there is nothing else.
 */
export function ownWindow(exe, { evenIfFailed = false } = {}) {
  if (!exe || !existsSync(exe) || !(evenIfFailed || isTrusted(exe))) return null
  return { id: OWN_ID, name: 'Emboss', engine: 'chromium', exe }
}

/** The process of the last window, which helps it end (`hurry`): its file is named like the launcher. */
export function lastWindowPid() {
  try {
    return Number(readFileSync(paths.windowPid, 'utf8')) || null
  } catch (error) {
    if (error.code !== 'ENOENT') throw error
    return null
  }
}

/** Without what would change how a program made with Electron runs, as when one of those started us. */
function environment() {
  const isOurs = ([name]) => !/^(ELECTRON_|NODE_OPTIONS$)/i.test(name)
  return Object.fromEntries(Object.entries(process.env).filter(isOurs))
}

/**
 * Starts it with the switches `args` and gives it its order: one line on its standard input, where no
 * other program sees the address with its ticket. `opened` resolves to `{ opened: true, pid }` or to
 * `{ error, isLate }`. `letGo` closes the line, by which one without a window ends. With `key` it asks
 * nothing of a program that cannot prove to be our server (`guard.mjs`); a server from before that has
 * no such proof, and then there is none.
 */
export function startOwn(browser, args, { url, isHidden = false, isQuiet = false, refusesFonts = false, key = null }) {
  const child = spawn(browser.exe, args, {
    // Not in the program folder, which an update renames while it may still be ending.
    cwd: DATA_DIR,
    env: environment(),
    detached: !isHidden,
    windowsHide: true,
    stdio: ['pipe', 'pipe', 'ignore']
  })
  const ended = new Promise((done) => {
    child.once('exit', (code) => done(code ?? -1))
    child.once('error', () => done(-1))
  })
  for (const pipe of [child.stdin, child.stdout]) pipe.on('error', () => {})
  const answer = new Promise((done) => {
    let text = ''
    child.stdout.setEncoding('utf8').on('data', (more) => {
      text += more
      // It says an empty line first.
      const line = text.split(/\r?\n/).slice(0, -1).find((one) => /^(ready|failed)\b/.test(one))
      if (line) done(line)
    })
  })
  const order = {
    url,
    origin: ORIGIN,
    place: join(paths.run, `${browser.profile}-place.json`),
    firstPlace: browser.firstPlace ?? null,
    name: browser.name,
    icon: config.icon,
    appId: config.appId,
    starter: launcherPath() ?? join(APP_DIR, 'Emboss.exe'),
    hidden: isHidden,
    quiet: isQuiet,
    refusesFonts,
    ...(key ? { key, mcpPort: config.mcp ? config.mcpPort : null } : {})
  }
  child.stdin.write(`${JSON.stringify(order)}\n`)
  let timer
  const late = new Promise((done) => (timer = setTimeout(done, READY_MS, null)))
  const opened = Promise.race([answer, late]).then((line) => {
    clearTimeout(timer)
    if (line === null) return { error: `it was not ready after ${READY_MS / 1_000} s`, isLate: true }
    const [word, ...rest] = line.split(' ')
    if (word === 'ready') return { opened: true, pid: child.pid }
    return { error: rest.join(' ') || 'it gave no reason' }
  })
  void ended.then(() => clearTimeout(timer))
  return { child, ended, opened, letGo: () => child.stdin.end() }
}

/**
 * Has `start(isLate)` start it until its page is there, twice if need be; `isLate` says that the first
 * one was too slow, and had to be ended. Resolves to what `start` gave, or to null while another has the
 * profile at the `deadline` or once `stillNeeded` says no. When neither opens, the next `ownWindow()`
 * leaves it out.
 */
export async function untilOpen(browser, start, { deadline, stillNeeded = () => true }) {
  let isLate = false
  for (let failures = 0; ; ) {
    const run = await start(isLate)
    isLate = false
    const first = await Promise.race([run.opened, run.ended.then((code) => ({ code }))])
    if (first.opened) {
      rmSync(paths.windowFailed, { force: true })
      return run
    }
    if (first.code === PROFILE_IN_USE) {
      if (!stillNeeded() || Date.now() > deadline) return null
      await sleep(300)
      continue
    }
    // Its reason may come a moment after its end.
    const told = first.error ? first : await Promise.race([run.opened, sleep(200, {}, { ref: false })])
    run.child.kill()
    await run.ended
    const reason = told.error ?? `it ended at once (code ${first.code})`
    failures++
    if (failures < 2) {
      isLate = told.isLate === true
      // The next one finds the profile as this one left it, whatever time that took.
      deadline = Math.max(deadline, Date.now() + PROFILE_MS)
      continue
    }
    rememberFailure(browser, reason)
    throw new WindowFailed(
      `Emboss's own window could not open (${reason}). Put the whole Emboss folder in its place again, or ` +
        'install a browser such as Chrome, Brave or Firefox, which Emboss uses then. After that, open Emboss again.'
    )
  }
}
