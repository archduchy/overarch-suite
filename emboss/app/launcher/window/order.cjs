// What the server tells this program to do: one line of JSON on standard input, read before anything
// else, so that the key in the address is on no command line. The answer is one line on standard
// output: `ready <pid>`, or `failed <text>`.
'use strict'
const fs = require('node:fs')
const net = require('node:net')
const path = require('node:path')

/** What the program ends with. 21 is Chromium's own number for a profile another one has open. */
const EXIT = { usual: 0, badOrder: 2, broken: 3, crashed: 4, inUse: 21 }

const MOST_LETTERS = 1 << 20
const OWN_ORIGIN = /^http:\/\/(127\.0\.0\.1|localhost):\d{1,5}$/
const TEXTS = ['url', 'origin', 'place', 'name', 'icon', 'appId', 'starter']
const PATHS = ['place', 'icon', 'starter']

function readLine() {
  const piece = Buffer.alloc(1 << 16)
  const all = []
  let length = 0
  while (length < MOST_LETTERS) {
    let read = 0
    try {
      read = fs.readSync(0, piece, 0, piece.length, null)
    } catch {
      // Closed, or there is none: someone opened this file itself.
    }
    if (read === 0) break
    all.push(Buffer.from(piece.subarray(0, read)))
    length += read
    if (piece.subarray(0, read).includes(10)) break
  }
  return Buffer.concat(all).toString('utf8').split('\n', 1)[0].trim()
}

/** The order, or an error that says what is wrong with it. */
function check(line) {
  const given = JSON.parse(line)
  if (typeof given !== 'object' || given === null) throw new Error('no order')
  for (const name of TEXTS) if (typeof given[name] !== 'string' || !given[name]) throw new Error(`no ${name}`)
  for (const name of PATHS) if (!path.isAbsolute(given[name])) throw new Error(`${name} is not a whole path`)
  if (!OWN_ORIGIN.test(given.origin)) throw new Error('the origin is not on this PC')
  if (!given.url.startsWith(`${given.origin}/`)) throw new Error('the address is not of the origin')
  const { url, origin, place, name, icon, appId, starter, firstPlace = null, downloads = null } = given
  const { key = null, mcpPort = null } = given
  if (key !== null && !/^[0-9a-f]{64}$/.test(key)) throw new Error('the key is not one')
  if (mcpPort !== null && !(Number.isInteger(mcpPort) && mcpPort > 0 && mcpPort < 65_536)) throw new Error('mcpPort is not a port')
  return {
    url, origin, place, name, icon, appId, starter, firstPlace, key, mcpPort,
    downloads: typeof downloads === 'string' && path.isAbsolute(downloads) ? downloads : null,
    isHidden: given.hidden === true,
    isQuiet: given.quiet === true,
    refusesFonts: given.refusesFonts === true
  }
}

function say(line) {
  try {
    fs.writeSync(1, `${line}\n`)
  } catch {
    // Whoever reads this may be gone.
  }
}

/** Calls back once the server has closed the input, however that happened. */
function whenServerIsGone(callback) {
  let isOver = false
  const over = () => {
    if (!isOver) callback()
    isOver = true
  }
  try {
    const input = new net.Socket({ fd: 0, readable: true, writable: false })
    input.on('error', over).on('end', over).on('close', over).resume()
  } catch {
    over()
  }
}

module.exports = { EXIT, check, readLine, say, whenServerIsGone }
