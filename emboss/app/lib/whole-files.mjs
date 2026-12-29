// Looks whether the files of a build are really there. Virus protection can take a new program away, or
// let nobody read it, without an error where it was made. For the builds alone; nothing works around it.
import { readdirSync, readFileSync } from 'node:fs'
import { basename, join, relative } from 'node:path'

/** The files in a folder and those in it, by their paths from there; none when it does not exist. */
export function filesIn(folder) {
  try {
    return readdirSync(folder, { recursive: true, withFileTypes: true })
      .filter((entry) => entry.isFile())
      .map((entry) => relative(folder, join(entry.parentPath, entry.name)))
  } catch (error) {
    if (error.code === 'ENOENT') return []
    throw error
  }
}

/** Throws a plain sentence unless every one of `names` in `folder` can be read and holds something. */
export function mustBeWhole(folder, names) {
  for (const name of names) {
    let size = 0
    try {
      size = readFileSync(join(folder, name)).length
    } catch {
      // Gone, or kept from us.
    }
    if (size > 0) continue
    throw new Error(
      `${basename(name)} was made, but it is gone or cannot be read (${join(folder, name)}). The virus protection of ` +
        'this PC may have stopped it: look there for what it says, and do not build again before that is clear.'
    )
  }
}
