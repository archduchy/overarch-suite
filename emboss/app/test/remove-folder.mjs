import { rmSync } from 'node:fs'

const PAUSE = new Int32Array(new SharedArrayBuffer(4))

/**
 * Deletes a test's folder. An ended server holds its files for a moment longer, and `rmSync` with
 * `maxRetries` gives up on a folder in use at once (Node 24 on Windows).
 */
export function removeFolder(folder) {
  for (const end = Date.now() + 30_000; ; Atomics.wait(PAUSE, 0, 0, 300)) {
    try {
      return rmSync(folder, { recursive: true, force: true })
    } catch (error) {
      if (Date.now() > end) throw error
    }
  }
}
