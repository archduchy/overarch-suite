// The profile: laid out as every browser built on Chromium does it, with the pages' data in `Default`,
// and held by one program at a time through `lockfile`.
'use strict'
const fs = require('node:fs')
const path = require('node:path')

// Of libuv: nobody else may open it, and Windows deletes it once it is closed, however the program ends.
const ALONE = 0x10000000
const TEMPORARY = 0x0040

const lockOf = (profile) => path.join(profile, 'lockfile')

/** Whether another program holds it. One left behind by a copy of the folder is not held. */
function isHeld(profile) {
  try {
    fs.closeSync(fs.openSync(lockOf(profile), 'r+'))
    return false
  } catch (error) {
    return error.code !== 'ENOENT'
  }
}

/**
 * Holds the profile without the window for messages by which others find a window of Emboss's; for
 * the editor without a window. False when another program has it.
 */
function holdQuietly(profile) {
  try {
    const { O_CREAT, O_RDWR } = fs.constants
    const lock = fs.openSync(lockOf(profile), O_CREAT | O_RDWR | ALONE | TEMPORARY)
    // Windows may take half a minute to clear an ended program away; the next one need not wait for that.
    process.once('exit', () => fs.closeSync(lock))
    return true
  } catch (error) {
    if (!['EBUSY', 'EPERM', 'EACCES'].includes(error.code)) throw error
    return false
  }
}

/** Takes the profile for this program, or returns false. With a window, others can find it by that. */
function take(app, profile, isHidden) {
  fs.mkdirSync(path.join(profile, 'Default'), { recursive: true })
  app.setPath('userData', profile)
  app.setPath('sessionData', path.join(profile, 'Default'))
  // Asked first, because the runtime would bring the other window forward.
  if (isHeld(profile)) return false
  return isHidden ? holdQuietly(profile) : app.requestSingleInstanceLock()
}

module.exports = { take }
