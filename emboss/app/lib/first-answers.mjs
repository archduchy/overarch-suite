// What Emboss answers when Claude says hello and asks for its tools, kept in a file, so that a new
// Claude session needs no server for it (`mcp.mjs`). One file for each build, version and version of
// the protocol. It counts only while all that shapes those answers is as it was; otherwise, and when
// the file is missing or damaged, the server is asked and the file written anew.
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { APP_DIR, config, CONFIG_FILE, currentBuild, paths } from './config.mjs'
import { parseMCPSettings } from './guard.mjs'

const PROTOCOL = /^\d{4}-\d{2}-\d{2}$/

const digest = (text) => createHash('sha256').update(text).digest('hex')
const complain = (what, error) => console.error(`The kept list of tools ${what}: ${error.message}`)

function textOf(file) {
  try {
    return readFileSync(file, 'utf8')
  } catch (error) {
    if (error.code === 'ENOENT') return null
    throw error
  }
}

/** Changes whenever the file is written again. */
function stampOf(file) {
  const { size, mtimeMs } = statSync(file)
  return `${size}-${mtimeMs}`
}

/** Whether the server with this id still runs. */
function runs(pid) {
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    return error.code === 'EPERM'
  }
}

/** The server started last: `{ build, pid }`, or null. */
const lastServer = () => JSON.parse(textOf(paths.serving) ?? 'null')

const prefixOf = (build) => `${build.id}_${build.version}_`

/**
 * Where the answers for `protocol` are kept, and all that shapes them; null when only the server can
 * say. Without a folder for designs the server may offer no files, so it is asked.
 */
function place(protocol) {
  if (typeof protocol !== 'string' || !PROTOCOL.test(protocol)) return null
  const build = currentBuild()
  if (!build || (config.designs.length > 0 && !config.designs.some((folder) => existsSync(folder)))) return null
  return {
    build,
    file: join(paths.firstAnswers, `${prefixOf(build)}${protocol}.json`),
    shapedBy: digest(JSON.stringify([
      build.id,
      build.version,
      protocol,
      stampOf(join(build.dir, 'mcp', 'server.mjs')),
      stampOf(join(APP_DIR, 'lib', 'server.mjs')),
      textOf(CONFIG_FILE),
      textOf(paths.mcpSettings)
    ]))
  }
}

/** The kept answers `{ hello, list }`, each a result as the server gave it, or null. */
export function keptAnswers(protocol) {
  try {
    const here = place(protocol)
    const text = here && textOf(here.file)
    if (!text) return null
    // One of before an update may still run, and answers as it always did.
    const last = lastServer()
    if (last && last.build !== here.build.id && runs(last.pid)) return null
    const { shapedBy, sum, answers } = JSON.parse(text)
    if (shapedBy !== here.shapedBy) return null
    if (typeof answers !== 'string' || digest(answers) !== sum) throw new Error('it is damaged')
    return JSON.parse(answers)
  } catch (error) {
    complain('is not used, so the server is asked', error)
    return null
  }
}

/**
 * Whether the running server gave its answers for the settings as they are on the disk now. It may
 * just be changing them, be of another build, or have started before `config.json` changed.
 */
function isUpToDate(build) {
  if (lastServer()?.build !== build.id) return false
  if (statSync(paths.serving).mtimeMs < statSync(CONFIG_FILE).mtimeMs) return false
  const { disabledTools, scope } = JSON.parse(textOf(paths.discovery) ?? '{}')
  const used = parseMCPSettings({ disabledTools, scope })
  let wanted = null
  try {
    wanted = parseMCPSettings(JSON.parse(textOf(paths.mcpSettings) ?? 'null'))
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error
    // The server goes on without them as well.
  }
  return used !== null && JSON.stringify(used) === JSON.stringify(wanted ?? { disabledTools: [], scope: 'document' })
}

/** Keeps what the server answered. Sessions that start together may all do so: each file is whole. */
export function keepAnswers(protocol, answers) {
  try {
    const here = place(protocol)
    if (!here || !isUpToDate(here.build)) return
    mkdirSync(paths.firstAnswers, { recursive: true })
    for (const name of readdirSync(paths.firstAnswers)) {
      if (!name.startsWith(prefixOf(here.build))) rmSync(join(paths.firstAnswers, name), { force: true })
    }
    const text = JSON.stringify(answers)
    const temp = `${here.file}.${process.pid}.tmp`
    try {
      writeFileSync(temp, JSON.stringify({ shapedBy: here.shapedBy, sum: digest(text), answers: text }), { mode: 0o600 })
      renameSync(temp, here.file)
    } catch (error) {
      rmSync(temp, { force: true })
      throw error
    }
  } catch (error) {
    // Such as while another session replaces the same file. The next one asks the server again.
    complain('could not be written', error)
  }
}
