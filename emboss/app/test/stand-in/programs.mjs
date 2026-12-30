// Programs that a test only pretends are there: Node runs a script in their place, so nothing is
// compiled and no window can open. Imported by a test, or with NODE_OPTIONS by the processes it starts.
import childProcess from 'node:child_process'
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { syncBuiltinESMExports } from 'node:module'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const scripts = () => JSON.parse(process.env.TEST_PROGRAMS ?? '{}')

/** The same function, but for our programs, which get the same words after the script's name. */
function forOurs(start) {
  return (program, args, options, ...more) => {
    const script = scripts()[program]
    if (!script) return start(program, args, options, ...more)
    const env = { ...(options.env ?? process.env), STAND_IN_FOR: program }
    return start(process.execPath, [script, ...args], { ...options, env, windowsHide: true }, ...more)
  }
}
childProcess.spawn = forOurs(childProcess.spawn)
childProcess.execFile = forOurs(childProcess.execFile)
syncBuiltinESMExports()

/** So that processes started by the test, and by those, do the same. */
export function alsoInProcesses() {
  process.env.NODE_OPTIONS = `--import=${import.meta.url}`
}

/** Puts a file at `program` that holds `content`, and has `script` beside this file run for it. */
export function pretend(program, script, content = '') {
  mkdirSync(dirname(program), { recursive: true })
  writeFileSync(program, content)
  process.env.TEST_PROGRAMS = JSON.stringify({ ...scripts(), [program]: fileURLToPath(new URL(script, import.meta.url)) })
  const at = (name) => join(dirname(program), name)
  const notes = () => (existsSync(at('starts')) ? readdirSync(at('starts')).filter((name) => name.endsWith('.json')).sort() : [])
  return {
    exe: program,
    write: (name, text) => writeFileSync(at(name), text),
    remove: (name) => rmSync(at(name), { force: true }),
    hasStarted: () => notes().length > 0,
    /** What each start since the last call wrote down, in order. */
    starts: () =>
      notes().map((name) => {
        const said = JSON.parse(readFileSync(join(at('starts'), name), 'utf8'))
        rmSync(join(at('starts'), name))
        return said
      })
  }
}
