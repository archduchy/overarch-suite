// The app's window: Emboss's own (`own-window.mjs`), or that of a browser with a profile of Emboss's
// own. A browser built on Chromium shows it like a program's window, Firefox as a normal page.
import { spawn } from 'node:child_process'
import { writeFileSync } from 'node:fs'

import { canStart, chooseBrowser } from './browsers.mjs'
import { fontsRefused, sharedArguments } from './chromium.mjs'
import { DATA_DIR, paths } from './config.mjs'
import { StartError } from './errors.mjs'
import { endLeftover } from './hidden.mjs'
import { isOwn, startOwn, untilOpen } from './own-window.mjs'
import { engine, folderOf, forgetPages, noteOpened, prepareProfile, profileFree, savedBrowser } from './profiles.mjs'

/** One that crashed or was ended may not be quite gone; a window started now would never show. */
const PROFILE_MS = 15_000

/** The browser the server made ready (`carry-over.mjs`). */
async function browserInUse() {
  const saved = savedBrowser()
  if (canStart(saved)) return saved
  // A server from before an update still runs: before 1.2.0 it names none, before 1.5.0 maybe Edge.
  const found = saved && (await chooseBrowser(saved)).all.find(({ id }) => id === saved.id)
  if (!found) throw new StartError('Emboss was just updated. Wait a minute, then open it again.')
  return { ...found, profile: saved.profile }
}

/**
 * What trials add to the window's command line. Checks from before 1.2.0, Overarch's among them, use
 * the old name, and ask for no window in Chromium's words. Firefox does not know those and would
 * show one, so it is told in its own.
 */
export function trialArguments({ engine: kind }, env = process.env) {
  const given = JSON.parse((env.EMBOSS_WINDOW_ARGS ?? env.EMBOSS_EDGE_ARGS) || '[]')
  return kind === 'firefox' && given.some(isHeadless) ? ['-headless'] : given
}

const isHeadless = (arg) => /^--?headless(=|$)/.test(arg)

/** Resolves to whether it opened: a window that is still there keeps a second one from it. */
async function spawnOwn(browser, url, renew, deadline, key) {
  const folder = folderOf(browser)
  const given = trialArguments(browser)
  const args = [...sharedArguments(folder), ...given.filter((arg) => !isHeadless(arg))]
  // The page of one that was too slow may have used the address, which lets in one page only. A start
  // that finds the profile in use has not: the next one goes on with the address it had.
  let address = url
  const start = async (isLate) => {
    if (isLate) address = await renew()
    return startOwn(browser, args, { url: address, isQuiet: given.some(isHeadless), refusesFonts: fontsRefused(folder), key })
  }
  const run = await untilOpen(browser, start, { deadline })
  if (!run) return false
  noteOpened(browser)
  writeFileSync(paths.windowPid, String(run.child.pid))
  // The window goes on without this program.
  run.letGo()
  run.child.stdout.destroy()
  run.child.unref()
  return true
}

/**
 * Opens the window with `url`; `renew` gives another address, for when a slow window has to be started
 * once more, and `key` is for Emboss's own (`startOwn`). Resolves to false when one that is still open
 * is in its way.
 */
export async function spawnWindow(url, renew = () => url, key = null) {
  const browser = await browserInUse()
  const deadline = Date.now() + PROFILE_MS
  if (!(await profileFree(browser, PROFILE_MS))) await endLeftover(browser)
  forgetPages(browser)
  const isFirst = prepareProfile(browser, { hidden: false })
  if (isOwn(browser)) return spawnOwn(browser, url, renew, deadline, key)
  const folder = folderOf(browser)
  const args = [
    ...trialArguments(browser),
    ...engine(browser).windowArguments(url, folder, isFirst)
  ]
  // Not in the program folder, which an update renames while the browser may still be ending.
  const child = spawn(browser.exe, args, {
    cwd: DATA_DIR,
    env: { ...process.env, ...engine(browser).environment },
    detached: true,
    stdio: 'ignore'
  })
  await new Promise((done, fail) => {
    child.once('spawn', done)
    child.once('error', (error) => fail(new StartError(`${browser.name} did not start (${error.code}).`)))
  })
  child.unref()
  return true
}
