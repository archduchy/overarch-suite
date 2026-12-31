// Puts the program folder of Emboss's own window in place of the one before it, also while that one runs.
// Windows lets nobody move the folder of a running program, or write to its files, but its program files
// can be moved out of it one by one. So only the files that changed are replaced, and the old ones wait
// in a folder beside it until nothing uses them. Used by `build.mjs` alone.
import { randomBytes } from 'node:crypto'
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync } from 'node:fs'
import { dirname, join } from 'node:path'

import { filesIn, mustBeWhole } from './whole-files.mjs'

const isEqual = (one, other) =>
  statSync(one).size === statSync(other).size && readFileSync(one).equals(readFileSync(other))

/** Removes what earlier calls left behind, but for what still runs. */
export function clearOldWindow(target) {
  const old = `${target}-old`
  for (const name of existsSync(old) ? readdirSync(old) : []) {
    try {
      rmSync(join(old, name), { recursive: true, force: true })
    } catch (error) {
      console.error(`An old copy of the window (${name}) could not be removed: ${error.message}`)
    }
  }
  if (existsSync(old) && readdirSync(old).length === 0) rmSync(old, { recursive: true, force: true })
}

/**
 * Makes `target` hold the same files as `made`, which `count` says the number of. Returns how many had to
 * change. When one cannot be replaced, or is not there afterwards, everything is put back and it throws.
 */
export function placeWindow(made, target, count) {
  clearOldWindow(target)
  const wanted = filesIn(made)
  if (!wanted.includes('Emboss.exe') || (count && wanted.length !== count)) {
    throw new Error(`The window was not built whole: ${wanted.length} files are there. Virus protection may have taken one away.`)
  }
  mustBeWhole(made, wanted)
  const before = new Set(filesIn(target))
  const changed = wanted.filter((name) => !before.has(name) || !isEqual(join(made, name), join(target, name)))
  const surplus = [...before].filter((name) => !wanted.includes(name))
  const aside = join(`${target}-old`, randomBytes(4).toString('hex'))
  const undo = []
  try {
    for (const name of [...surplus, ...changed]) {
      const [place, old] = [join(target, name), join(aside, name)]
      if (before.has(name)) {
        mkdirSync(dirname(old), { recursive: true })
        renameSync(place, old)
        undo.push(() => renameSync(old, place))
      }
      if (surplus.includes(name)) continue
      mkdirSync(dirname(place), { recursive: true })
      try {
        copyFileSync(join(made, name), place)
      } catch (error) {
        // What is there of it; a folder in its place is not ours to remove.
        if (existsSync(place) && statSync(place).isFile()) rmSync(place, { force: true })
        throw error
      }
      undo.push(() => rmSync(place, { force: true }))
    }
    mustBeWhole(target, wanted)
  } catch (error) {
    for (const step of undo.reverse()) step()
    clearOldWindow(target)
    if (!error.code) throw error
    throw new Error(`The window could not be replaced (${error.code}). Close Emboss, then build again.`)
  }
  clearOldWindow(target)
  return changed.length + surplus.length
}
