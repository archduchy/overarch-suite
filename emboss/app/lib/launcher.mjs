// `Emboss.exe`, which does what Node.js cannot ask of Windows.
import { spawn } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'

import { APP_DIR, DATA_DIR } from './config.mjs'

/** `Emboss.exe`, here or one folder up as in the copy for friends; undefined if it is gone. */
export const launcherPath = () =>
  [APP_DIR, dirname(APP_DIR)].map((folder) => join(folder, 'Emboss.exe')).find((path) => existsSync(path))

/**
 * The same, but only when it knows `option`. One from before an update takes any other for a double
 * click and opens the window on the person's screen. A .NET program holds its texts as UTF-16.
 */
export function launcherFor(option) {
  const path = launcherPath()
  try {
    return path && readFileSync(path).includes(option, 0, 'utf16le') ? path : undefined
  } catch (error) {
    // An update is just replacing it.
    if (!['ENOENT', 'EBUSY', 'EPERM', 'EACCES'].includes(error.code)) throw error
    return undefined
  }
}

/** Helps a browser that is closing to end, the one with this id or any; see `Hurry` in the launcher. */
export function hurry(exe, pid) {
  const launcher = exe && launcherFor('--hurry')
  if (!launcher) return
  const args = ['--hurry', basename(exe).replace(/\.exe$/i, ''), ...(pid ? [String(pid)] : [])]
  const child = spawn(launcher, args, { cwd: DATA_DIR, detached: true, stdio: 'ignore' })
  child.once('error', (error) => console.error(`Emboss.exe --hurry did not start: ${error.message}`))
  child.unref()
}
