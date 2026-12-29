// The browsers on this PC that Emboss can use, for the tests that need a real one, and a port nothing uses.
// `window` is Emboss's own: `build.mjs` makes it, and EMBOSS_WINDOW names another folder.
import { existsSync } from 'node:fs'
import { createServer } from 'node:net'

import { describeBrowser, usualPlaces } from '../lib/browsers.mjs'
import { ownProgram, ownWindow } from '../lib/own-window.mjs'

const find = (file) => usualPlaces().find((path) => path.endsWith(`\\${file}.exe`))

export const installed = {
  chrome: find('chrome'),
  brave: find('brave'),
  firefox: find('firefox'),
  window: existsSync(ownProgram()) ? ownProgram() : undefined
}

const isOwn = (exe) => exe !== undefined && exe === installed.window
export const describe = (exe) => (isOwn(exe) ? ownWindow(exe, { evenIfFailed: true }) : describeBrowser(exe))

/** What to tell the program is on the PC (EMBOSS_BROWSERS), the default first. */
export function onPC(...found) {
  const browsers = found.filter((exe) => exe && !isOwn(exe))
  return JSON.stringify({ default: browsers[0] ?? null, installed: browsers, window: found.find(isOwn) })
}

export const freePort = () =>
  new Promise((done) => {
    const probe = createServer().listen(0, '127.0.0.1', () => {
      const { port } = probe.address()
      probe.close(() => done(port))
    })
  })
