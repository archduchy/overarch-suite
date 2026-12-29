// What nobody expected, written down beside the other files of a run.
'use strict'
const fs = require('node:fs')
const path = require('node:path')

const MOST_BYTES = 1 << 20
let file = null

function noteIn(folder) {
  file = path.join(folder, 'window-errors.log')
}

function note(what) {
  if (!file) return
  try {
    if (fs.existsSync(file) && fs.statSync(file).size > MOST_BYTES) fs.renameSync(file, `${file}.old`)
    fs.appendFileSync(file, `${new Date().toISOString()} ${what?.stack ?? what}\n`)
  } catch {
    // Nothing more can be done.
  }
}

module.exports = { note, noteIn }
