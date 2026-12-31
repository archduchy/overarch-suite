import { rmSync } from 'node:fs'

const PAUSE = new Int32Array(new SharedArrayBuffer(4))
const PAUSE_MS = 100
/** How long an ended program or a virus scanner may still hold a file. */
const REMOVE_MS = 3000

/**
 * Removes a folder, with tries for `limit` ms while something still holds it: `rmSync` with
 * `maxRetries` gives up on a folder in use at once (Node 24 on Windows). Throws the last error.
 */
export function removeFolder(folder, limit = REMOVE_MS) {
  for (const end = Date.now() + limit; ; Atomics.wait(PAUSE, 0, 0, PAUSE_MS)) {
    try {
      return rmSync(folder, { recursive: true, force: true })
    } catch (error) {
      if (Date.now() >= end) throw error
    }
  }
}

/** Removes a folder that the next run clears away too; says so when it is still in use. */
export function tidyFolder(folder, say = console.error, limit = REMOVE_MS) {
  try {
    removeFolder(folder, limit)
    return true
  } catch (error) {
    say(`${folder} could not be removed yet: ${error.message}`)
    return false
  }
}
