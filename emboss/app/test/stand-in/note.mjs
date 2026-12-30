// A program that a test only pretends is there writes down what happened to it. Each note is a file
// of its own that gets its name when it is complete, so a test that looks meanwhile reads no half one.
import { mkdirSync, renameSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

/** Beside the program; the names sort by time, as this clock is the same in every process. */
export function note(said) {
  const folder = join(dirname(process.env.STAND_IN_FOR), 'starts')
  mkdirSync(folder, { recursive: true })
  const name = join(folder, `${String(process.hrtime.bigint()).padStart(20, '0')}-${process.pid}`)
  writeFileSync(`${name}.part`, JSON.stringify(said))
  renameSync(`${name}.part`, `${name}.json`)
}
