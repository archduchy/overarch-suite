// Emboss's version number. `version.json` holds it and is raised by hand; a build records the one it
// was made as, and going back to a build puts that build's number into the file again.
import { readFileSync, renameSync, writeFileSync } from 'node:fs'

import { paths } from './config.mjs'

/** The number in `version.json`; throws when it is not three whole numbers. */
export function readVersion() {
  const { version } = JSON.parse(readFileSync(paths.version, 'utf8'))
  if (typeof version !== 'string' || !/^\d+\.\d+\.\d+$/.test(version)) {
    throw new Error(`"version" in ${paths.version} must be three numbers, such as 1.0.0`)
  }
  return version
}

/** Writes the number in one step, since Overarch reads the file at any time. */
export function writeVersion(version) {
  const temp = `${paths.version}.${process.pid}.tmp`
  writeFileSync(temp, `{ "version": "${version}" }\n`)
  renameSync(temp, paths.version)
}
