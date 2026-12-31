// Files the person starts Emboss with: a double-clicked design, or one dropped on Emboss.exe. They
// may lie anywhere on this PC, so the MCP server reads and saves each of them for the page besides
// the folders of `config.json` (`givenFiles`); Claude's own file tools still reach only those.
// A document Claude opened or saved in its project or another allowed folder is kept here too, since
// the page reaches it by itself no more than it does a file from the person. Remembered, so that
// Home's recent files and a tab left open find them after a restart.
import { readFileSync, realpathSync, statSync, writeFileSync } from 'node:fs'
import { isAbsolute } from 'node:path'

const WAIT_MS = 120_000
const MAX_OFFER = 100
const MAX_KEPT = 1_000

/** The file's one true path, or null when there is no such file. */
export function findGiven(path) {
  if (typeof path !== 'string' || !isAbsolute(path)) return null
  try {
    const real = realpathSync.native(path)
    return statSync(real).isFile() ? real : null
  } catch {
    return null
  }
}

function readKept(file) {
  try {
    const kept = JSON.parse(readFileSync(file, 'utf8'))
    return Array.isArray(kept) ? kept.filter((path) => typeof path === 'string') : []
  } catch (error) {
    if (error.code !== 'ENOENT') console.error(`The files given before could not be read: ${error.message}`)
    return []
  }
}

/** Holds files until a window takes them, once, or until they are too old; `file` keeps which. */
export function createGivenFiles(file, now = Date.now) {
  let kept = new Set(readKept(file))
  let paths = []
  let until = 0
  const waiting = () => {
    if (now() >= until) paths = []
    return paths.length > 0
  }
  const keep = (found) => {
    kept = new Set([...found, ...kept].slice(0, MAX_KEPT))
    writeFileSync(file, JSON.stringify([...kept]), { mode: 0o600 })
  }
  return {
    waiting,
    has: (path) => kept.has(path),
    /** Lets the page read and save one more, which may not be there yet; no window opens it. */
    keep: (path) => kept.has(path) || keep([path]),
    /** Whether all of them are files; otherwise nothing changes. */
    offer(given) {
      if (!Array.isArray(given) || given.length === 0 || given.length > MAX_OFFER) return false
      const found = given.map(findGiven)
      if (found.includes(null)) return false
      waiting()
      paths = [...new Set([...paths, ...found])]
      until = now() + WAIT_MS
      keep(found)
      return true
    },
    take() {
      const taken = waiting() ? paths : []
      paths = []
      return taken
    }
  }
}
