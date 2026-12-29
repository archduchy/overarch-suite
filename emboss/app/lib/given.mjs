// Files the person starts Emboss with: a double-clicked design, or one dropped on Emboss.exe. They
// may lie anywhere on this PC, so the MCP server reads and saves each of them for the page besides
// the folders of `config.json` (`givenFiles`); Claude's own file tools still reach only those.
// Remembered, so that Home's recent files and a tab left open find them after a restart.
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
  } catch {
    // None given yet.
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
  return {
    waiting,
    has: (path) => kept.has(path),
    /** Whether all of them are files; otherwise nothing changes. */
    offer(given) {
      if (!Array.isArray(given) || given.length === 0 || given.length > MAX_OFFER) return false
      const found = given.map(findGiven)
      if (found.includes(null)) return false
      waiting()
      paths = [...new Set([...paths, ...found])]
      until = now() + WAIT_MS
      kept = new Set([...found, ...kept].slice(0, MAX_KEPT))
      writeFileSync(file, JSON.stringify([...kept]), { mode: 0o600 })
      return true
    },
    take() {
      const taken = waiting() ? paths : []
      paths = []
      return taken
    }
  }
}
