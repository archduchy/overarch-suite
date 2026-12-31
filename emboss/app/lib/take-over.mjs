// The friends' copy once kept its data in local app data (`oldLocalFolder` in config.json). The first
// start of a newer one copies the settings, recovery copies and version history from there. The old
// folder is left as it is.
import { createHash } from 'node:crypto'
import { cpSync, existsSync, readdirSync, renameSync, rmSync } from 'node:fs'
import { createServer } from 'node:net'
import { basename, join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'

import { DATA_DIR, OLD_DATA_DIR, paths } from './config.mjs'
import { StartError } from './errors.mjs'
import { tidyFolder } from './remove-folder.mjs'

/** What the browser makes again by itself, and what is only true of a running window. */
const LEFT_BEHIND = new Set([
  'Cache', 'Code Cache', 'GPUCache', 'GrShaderCache', 'ShaderCache', 'GraphiteDawnCache',
  'DawnGraphiteCache', 'DawnWebGPUCache', 'Crashpad', 'BrowserMetrics', 'component_crx_cache', 'lockfile'
])
const COPYING = 'taking-over-'
/** How long to wait for another start that is copying. */
const WAIT_MS = 120_000
/** A virus scanner reads new files at once, and Windows moves no folder with a file being read. */
const BUSY = new Set(['EPERM', 'EACCES', 'EBUSY'])
const BUSY_MS = 15_000

/**
 * Lets one start at a time copy: a pipe of this name has one owner, and Windows takes it back
 * when that program ends, however it does. Resolves to what gives it back.
 */
async function lockCopying() {
  const name = createHash('sha256').update(DATA_DIR.toLowerCase()).digest('hex').slice(0, 32)
  for (const deadline = Date.now() + WAIT_MS; ; await sleep(100)) {
    const lock = createServer((socket) => socket.destroy())
    const failed = await new Promise((done) =>
      lock.once('error', done).listen(`\\\\.\\pipe\\emboss-take-over-${name}`, () => done(null))
    )
    if (!failed) return () => new Promise((done) => lock.close(done))
    if (failed.code !== 'EADDRINUSE' || Date.now() > deadline) {
      throw new StartError(
        `Your settings could not be copied from ${OLD_DATA_DIR} (${failed.code}). ` +
          'Close all Emboss windows and open Emboss again.'
      )
    }
  }
}

function isRunning(pid) {
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    return error.code === 'EPERM'
  }
}

const needsTakeOver = () => OLD_DATA_DIR !== null && !existsSync(paths.edgeProfile) && !existsSync(paths.browser)

/** Copies the old data once: only while this copy has no window profile of its own. */
export async function takeOverOldData() {
  if (!needsTakeOver() || !existsSync(join(OLD_DATA_DIR, basename(paths.edgeProfile), 'Local State'))) return
  const unlock = await lockCopying()
  try {
    // Another start may have done it meanwhile.
    if (needsTakeOver()) await copyOldData()
  } finally {
    await unlock()
  }
}

/** Gives a finished folder its name, waiting for a virus scanner to be done with it. */
export async function moveIntoPlace(temp, place) {
  for (const deadline = Date.now() + BUSY_MS; ; await sleep(50)) {
    try {
      return renameSync(temp, place)
    } catch (error) {
      if (!BUSY.has(error.code) || existsSync(place) || Date.now() > deadline) throw error
    }
  }
}

async function copyOldData() {
  const old = join(OLD_DATA_DIR, basename(paths.edgeProfile))
  // The browser holds this file for as long as a window uses the profile.
  if (existsSync(join(old, 'lockfile'))) {
    throw new StartError('An older Emboss is still open. Close its window, then open Emboss again.')
  }
  for (const name of readdirSync(DATA_DIR)) {
    if (!name.startsWith(COPYING)) continue
    const pid = Number(name.slice(COPYING.length))
    // One of a version from before the lock may still be at it.
    if (pid === process.pid || !isRunning(pid)) rmSync(join(DATA_DIR, name), { recursive: true, force: true })
  }
  const temp = join(DATA_DIR, `${COPYING}${process.pid}`)
  try {
    cpSync(old, temp, { recursive: true, filter: (path) => !LEFT_BEHIND.has(basename(path)) })
    const settings = join(OLD_DATA_DIR, 'run', basename(paths.mcpSettings))
    if (existsSync(settings) && !existsSync(paths.mcpSettings)) cpSync(settings, paths.mcpSettings)
    // In one step, so that a start that was stopped halfway is done again.
    await moveIntoPlace(temp, paths.edgeProfile)
  } catch (error) {
    // A rest is cleared away by the next start, above.
    tidyFolder(temp)
    // Another start was faster.
    if (existsSync(paths.edgeProfile)) return
    throw new StartError(
      `Your settings could not be copied from ${OLD_DATA_DIR} (${error?.code ?? error?.message}). ` +
        'Close all Emboss windows and open Emboss again.'
    )
  }
}
