// The browser without a window, for when Claude works in Emboss and nobody asked to see it. It is the
// same browser with the same profile as the window (`window.mjs`), so only one of the two runs at a
// time. One built on Chromium is steered through two pipes that only this process holds, and ends
// when they close. Firefox gets its address as it starts, and its page closes it when this server
// says so or is gone (`farewell.mjs`). Emboss's own window ends when the line on which it got its order
// closes. So none outlives the server that started it.
import { execFile, spawn } from 'node:child_process'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'

import { canStart, nameOf } from './browsers.mjs'
import { fontsRefused, sharedArguments } from './chromium.mjs'
import { DATA_DIR, ORIGIN } from './config.mjs'
import { StartError } from './errors.mjs'
import { hurry } from './launcher.mjs'
import { isOwn, PROFILE_IN_USE, startOwn, untilOpen } from './own-window.mjs'
import { engine, folderOf, forgetPages, noteOpened, prepareProfile, profileFree, profileTaken } from './profiles.mjs'

/** A browser whose window just closed holds the profile for some seconds more. */
const PROFILE_DEADLINE_MS = 60_000
/** Firefox takes some seconds to end the clean way; our own has its page say goodbye. */
const CLOSE_MS = { chromium: 4_000, firefox: 20_000, own: 20_000 }
/** After this long one that closes is helped to end. */
const HURRY_MS = { chromium: 400, firefox: 6_000, own: 1_500 }
const kindOf = (browser) => (isOwn(browser) ? 'own' : browser.engine)
const ANSWER_MS = 15_000
const LEFTOVER_MS = 30_000

/** Chromium's own protocol over its two pipes: one JSON message after another, each ending in a zero. */
function talkTo(child, name) {
  const [toBrowser, fromBrowser] = [child.stdio[3], child.stdio[4]]
  const waiting = new Map()
  let ids = 0
  let rest = ''
  for (const pipe of [toBrowser, fromBrowser]) pipe.on('error', () => {})
  fromBrowser.setEncoding('utf8').on('data', (text) => {
    const messages = (rest + text).split('\0')
    rest = messages.pop()
    for (const message of messages) {
      const { id, result, error } = JSON.parse(message)
      waiting.get(id)?.(error ? { error } : result)
      waiting.delete(id)
    }
  })
  return async (method, params = {}, sessionId) => {
    const id = ++ids
    const answer = new Promise((done) => waiting.set(id, done))
    toBrowser.write(`${JSON.stringify({ id, method, params, sessionId })}\0`)
    const result = await Promise.race([answer, sleep(ANSWER_MS, null, { ref: false })])
    if (!result || result.error) {
      throw new Error(`${name} did not do ${method}: ${result?.error?.message ?? 'no answer'}`)
    }
    return result
  }
}

function launch(browser, args, stdio) {
  prepareProfile(browser, { hidden: true })
  forgetPages(browser)
  const child = spawn(browser.exe, args, {
    // Not in the program folder, which an update renames while the browser may still be ending.
    cwd: DATA_DIR,
    env: { ...process.env, ...engine(browser).environment },
    windowsHide: true,
    stdio
  })
  const ended = new Promise((done) => {
    child.once('exit', (code) => done(code ?? -1))
    child.once('error', () => done(-1))
  })
  return { child, ended }
}

/**
 * Resolves once it is out of the way. Our own lets go of the profile when all is written down;
 * Windows can take up to half a minute more to end the program.
 */
async function outOfTheWay(browser, ended) {
  if (!isOwn(browser)) return ended
  let isOver = false
  void ended.then(() => (isOver = true))
  while (!isOver && profileTaken(browser)) await Promise.race([ended, sleep(50)])
}

/**
 * Ends it the clean way with `ask`, so that it writes down what it holds, or else by force after
 * `patience`. Resolves to whether it was the clean way.
 */
async function close(browser, { child, ended }, ask, patience = CLOSE_MS[kindOf(browser)]) {
  ask()
  const gone = outOfTheWay(browser, ended).then(() => true)
  const leftIn = (time) => Promise.race([gone, sleep(time, false, { ref: false })])
  if (await leftIn(HURRY_MS[kindOf(browser)])) return true
  hurry(browser.exe, child.pid)
  const isClean = await leftIn(patience)
  if (!isClean) killAll(child)
  await gone
  return isClean
}

/** Firefox's first process only waits for the one that does the work, which has to end too. */
function killAll(child) {
  const taskkill = join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'taskkill.exe')
  spawn(taskkill, ['/T', '/F', '/PID', String(child.pid)], { windowsHide: true, stdio: 'ignore' })
    .once('error', () => child.kill())
    .once('exit', () => child.kill())
}

/**
 * A Firefox without a window whose server ended before its page was there has nothing that would
 * close it, and holds the profile. Ends that one alone: started without a window, on this profile.
 * Resolves to whether the profile is free now. Others are not touched, nor is one with a window.
 */
export async function endLeftover(browser) {
  if (browser.engine !== 'firefox') return false
  const powershell = join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
  const env = { ...process.env, EMBOSS_LEFT_EXE: browser.exe, EMBOSS_LEFT_FOLDER: folderOf(browser) }
  const command = `Get-CimInstance Win32_Process | Where-Object {
    $line = $_.CommandLine
    $line -and $_.ExecutablePath -eq $env:EMBOSS_LEFT_EXE -and $line.Contains(' -headless ') -and
    ($line.Contains($env:EMBOSS_LEFT_FOLDER + ' ') -or $line.Contains($env:EMBOSS_LEFT_FOLDER + '"'))
  } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force }`
  await new Promise((done) =>
    execFile(powershell, ['-NoProfile', '-NonInteractive', '-Command', command], { env, windowsHide: true, timeout: LEFTOVER_MS }, done)
  )
  return profileFree(browser, ANSWER_MS)
}

async function goTo({ send, name, profile }, url) {
  if (!fontsRefused(profile)) {
    const fonts = { origin: ORIGIN, permission: { name: 'local-fonts' }, setting: 'granted' }
    // A browser that does not know it draws with the fonts Emboss brings and those from the web.
    await send('Browser.setPermission', fonts).catch((error) =>
      console.error(`${name} did not take the leave for fonts: ${error.message}`)
    )
  }
  const isPage = ({ type }) => type === 'page'
  let pages = (await send('Target.getTargets')).targetInfos.filter(isPage)
  // It can answer before its first page is there.
  for (const deadline = Date.now() + ANSWER_MS; pages.length === 0 && Date.now() < deadline; ) {
    await sleep(100)
    pages = (await send('Target.getTargets')).targetInfos.filter(isPage)
  }
  // Any other is one that it opened again by itself after a crash; there may be one editor only.
  const page = pages.find(({ url }) => url === 'about:blank') ?? pages[0]
  if (!page) throw new Error(`${name} opened no page`)
  for (const { targetId } of pages) {
    if (targetId === page.targetId) continue
    await send('Target.closeTarget', { targetId }).catch((error) =>
      console.error(`${name} kept a page it had opened again: ${error.message}`)
    )
  }
  const { sessionId } = await send('Target.attachToTarget', { targetId: page.targetId, flatten: true })
  const { errorText } = await send('Page.navigate', { url }, sessionId)
  if (errorText) throw new Error(`${name} could not open the editor: ${errorText}`)
  // It steers nothing from here on.
  await send('Target.detachFromTarget', { sessionId })
}

function startFirefox(browser, url, sayGoodbye) {
  const run = launch(browser, engine(browser).hiddenArguments(folderOf(browser), url), 'ignore')
  const opened = new Promise((done) => run.child.once('spawn', () => done({ opened: true })))
  return { ...run, opened, close: (patience) => close(browser, run, sayGoodbye, patience) }
}

function startChromium(browser, url) {
  const args = engine(browser).hiddenArguments(folderOf(browser))
  const run = launch(browser, args, ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'])
  const send = talkTo(run.child, browser.name)
  const opened = goTo({ send, name: browser.name, profile: folderOf(browser) }, url).then(
    () => ({ opened: true }),
    (error) => ({ error })
  )
  return { ...run, opened, close: (patience) => close(browser, run, () => void send('Browser.close').catch(() => {}), patience) }
}

function startOwnHidden(browser, url, key) {
  prepareProfile(browser, { hidden: true })
  const profile = folderOf(browser)
  const run = startOwn(browser, sharedArguments(profile), { url, isHidden: true, refusesFonts: fontsRefused(profile), key })
  return { ...run, close: (patience) => close(browser, run, run.letGo, patience) }
}

const running = (browser, { child, ended, close: end }) =>
  ({ pid: child.pid, ended, close: end, hurry: () => hurry(browser.exe, child.pid) })

/**
 * Starts the browser without a window and opens the address `makeUrl` gives in it. Resolves to
 * `{ pid, ended, close, hurry }`, where `ended` resolves once the process is gone and `hurry` helps
 * one that is ending, or to null once `stillNeeded` says no while another holds the profile.
 * `sayGoodbye` has a page in Firefox close itself. `key` is for Emboss's own window (`startOwn`).
 */
export async function startHidden(browser, makeUrl, { stillNeeded = () => true, sayGoodbye = () => {}, key = null } = {}) {
  if (!canStart(browser)) throw new StartError(`Emboss does not start ${nameOf(browser.id)}. Open Emboss again.`)
  const deadline = Date.now() + PROFILE_DEADLINE_MS
  // One that lost its first process goes on, and still hears this.
  if (profileTaken(browser)) sayGoodbye()
  for (;;) {
    const isFree = await profileFree(browser, deadline - Date.now(), stillNeeded)
    if (!stillNeeded()) return null
    if (isOwn(browser)) {
      const run = await untilOpen(browser, () => startOwnHidden(browser, makeUrl(), key), { deadline, stillNeeded })
      if (run) {
        noteOpened(browser)
        return running(browser, run)
      }
      if (!stillNeeded()) return null
      throw notAnswering()
    }
    // Chromium says so itself; Firefox would wait for an answer nobody can give.
    if (!isFree && browser.engine === 'firefox' && !(await endLeftover(browser))) throw notAnswering()
    const start = browser.engine === 'firefox' ? startFirefox : startChromium
    const run = start(browser, makeUrl(), sayGoodbye)
    const first = await Promise.race([run.ended.then((code) => ({ code })), run.opened])
    if (first.opened) return running(browser, run)
    if (first.error) {
      run.child.kill()
      await run.ended
      throw first.error
    }
    if (first.code !== PROFILE_IN_USE) throw new StartError(`${browser.name} ended at once (code ${first.code}).`)
    if (Date.now() > deadline) throw notAnswering()
    await sleep(300)
  }
}

const notAnswering = () =>
  new StartError('A window of Emboss is open but does not answer. Ask the person to close it, then try again.')
