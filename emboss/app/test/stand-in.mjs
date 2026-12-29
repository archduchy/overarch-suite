// The browser of the tests that run without one. Emboss takes it for this PC's Chrome and makes a
// profile for it as for any, which a test can look for, but it is an empty file that cannot start.
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

/** The settings for the programs a test starts, so that none looks for a browser on this PC. */
export function standInBrowser(root) {
  const folder = join(root, 'stand-in')
  mkdirSync(folder, { recursive: true })
  for (const name of ['chrome.exe', 'chrome_100_percent.pak']) writeFileSync(join(folder, name), '')
  const exe = join(folder, 'chrome.exe')
  return { EMBOSS_BROWSERS: JSON.stringify({ default: exe, installed: [exe] }) }
}
