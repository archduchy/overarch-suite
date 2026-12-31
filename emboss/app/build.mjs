// Builds Emboss from the repository named in config.json:  node build.mjs [--quick]
// The new build is made in a folder of its own and only becomes the one in use when every step
// worked; the one before it is kept (node build.mjs --back returns to it).
// node build.mjs --take <folder of a finished build>  puts a build that another copy of Emboss made
// and tried in use here, in seconds and without the repository.
import { spawnSync } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import {
  copyFileSync, cpSync, existsSync, readdirSync, readFileSync, renameSync, rmSync,
  statSync, writeFileSync
} from 'node:fs'
import { basename, dirname, join, resolve } from 'node:path'
import { isDeepStrictEqual } from 'node:util'

import { APP_DIR, buildVersion, config, currentBuild, DATA_DIR, ensureDataDir, paths } from './lib/config.mjs'
import { makeLauncher } from './lib/make-launcher.mjs'
import { makeWindow } from './lib/make-window.mjs'
import { ownProgram } from './lib/own-window.mjs'
import { placeWindow } from './lib/place-window.mjs'
import { readVersion, writeVersion } from './lib/version.mjs'
import { mustBeWhole } from './lib/whole-files.mjs'

const TOOLS = resolve(APP_DIR, '..', 'tools-local')
const BUN_DIR = join(TOOLS, 'node_modules', 'bun', 'bin')
const repo = config.repo
const say = (text) => console.log(text)

/** git-bash, which the project's own scripts need; Windows' own `bash` is something else. */
const BASH = [
  process.env.EMBOSS_BASH,
  join(process.env.ProgramFiles ?? 'C:\\Program Files', 'Git', 'bin', 'bash.exe')
].find((path) => path && existsSync(path))

function run(title, command, args, extraEnv = {}) {
  const start = Date.now()
  say(`- ${title}...`)
  const env = { ...process.env, ...extraEnv, PATH: `${BUN_DIR};${process.env.PATH}` }
  for (const name of ['NODE_ENV', 'OPENPENCIL_DEV_TOKEN']) delete env[name]
  const result = spawnSync(command, args, { cwd: existsSync(repo) ? repo : APP_DIR, env, encoding: 'utf8', maxBuffer: 1e8, windowsHide: true })
  if (result.status !== 0) {
    const output = `${result.stdout ?? ''}\n${result.stderr ?? ''}\n${result.error ?? ''}`.trim()
    throw new Error(`${title} failed:\n${output.split('\n').slice(-25).join('\n')}`)
  }
  say(`  done in ${Math.round((Date.now() - start) / 1000)} s`)
}

function setCurrent(id, previous) {
  const temp = `${paths.current}.${process.pid}.tmp`
  writeFileSync(temp, JSON.stringify({ id, previous }))
  renameSync(temp, paths.current)
}

/** Keeps the build in use, the one before it, and one a server still serves. */
function removeOldBuilds(keep) {
  try {
    const { build, pid } = JSON.parse(readFileSync(paths.serving, 'utf8'))
    process.kill(pid, 0)
    keep.push(build)
  } catch (error) {
    // Nothing is being served, or its server has ended.
    if (error.code !== 'ENOENT' && error.code !== 'ESRCH') throw error
  }
  for (const entry of readdirSync(paths.builds, { withFileTypes: true })) {
    if (entry.isDirectory() && !keep.includes(entry.name)) {
      rmSync(join(paths.builds, entry.name), { recursive: true, force: true })
    }
  }
}

/** Gives the page our one icon, which the browser also shows on the window. */
function useIcon(web) {
  const page = join(web, 'index.html')
  const html = readFileSync(page, 'utf8')
  const bare = html.replace(/[ \t]*<link rel="(?:icon|apple-touch-icon)"[^>]*>\r?\n?/g, '')
  // A name that changes with the picture, since browsers remember icons by address.
  const name = `icon-${createHash('sha256').update(readFileSync(config.icon)).digest('hex').slice(0, 10)}.ico`
  copyFileSync(config.icon, join(web, name))
  copyFileSync(config.icon, join(web, 'favicon.ico'))
  writeFileSync(page, bare.replace('</head>', `    <link rel="icon" href="/${name}" sizes="any" />\n  </head>`))
}

/** Makes Emboss.exe and puts it in place of the one before it. */
function buildLauncher() {
  say('- Making the launcher...')
  const made = makeLauncher(join(DATA_DIR, 'launcher'), config.icon, {
    Node: process.execPath,
    Icon: config.icon,
    AppId: config.appId,
    AppFolder: '',
    HomeFolder: ''
  })
  mustBeWhole(dirname(made), [basename(made)])
  const target = join(APP_DIR, 'Emboss.exe')
  if (existsSync(target)) {
    // A running program cannot be overwritten, but it can be moved aside.
    rmSync(`${target}.old`, { force: true })
    renameSync(target, `${target}.old`)
  }
  copyFileSync(made, target)
  try {
    mustBeWhole(APP_DIR, ['Emboss.exe'])
  } catch (error) {
    if (existsSync(`${target}.old`)) {
      rmSync(target, { force: true })
      renameSync(`${target}.old`, target)
    }
    throw error
  }
  rmSync(`${target}.old`, { force: true })
}

/** Whether the page has the bar and the buttons that Emboss's own window leaves to it. */
const knowsWindow = (web) =>
  readdirSync(join(web, 'assets'))
    .filter((name) => name.endsWith('.js'))
    .some((name) => readFileSync(join(web, 'assets', name), 'utf8').includes('embossWindow'))

/** Makes Emboss's own window and puts it in place of the one before it, which may be open. */
function buildWindow() {
  say('- Making the window...')
  const made = join(DATA_DIR, 'window-making')
  rmSync(made, { recursive: true, force: true })
  try {
    const { electron, bytes, files } = makeWindow(made)
    const changed = placeWindow(made, dirname(ownProgram()), files)
    // Another program gets its own tries (`own-window.mjs`).
    if (changed > 0) rmSync(paths.windowFailed, { force: true })
    say(`  Electron ${electron}, ${Math.round(bytes / 1e6)} MB; ${changed} files changed`)
  } finally {
    rmSync(made, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
  }
}

function build() {
  const modes = join(repo, 'vite', 'modes.ts')
  if (!existsSync(modes)) throw new Error(`${repo} is not the app's repository`)
  if (!readFileSync(modes, 'utf8').includes("'local-app'")) {
    throw new Error(`${repo} does not have the "local-app" build yet (vite/modes.ts)`)
  }
  // Read once, so that the editor, the connector, and the record all say the same.
  const version = readVersion()
  const named = { EMBOSS_VERSION: version }
  if (!existsSync(config.icon)) throw new Error(`The icon ${config.icon} is missing`)
  if (!BASH) throw new Error('Git for Windows was not found')
  const slot = (...command) => [join(TOOLS, 'slot.sh'), 'run', ...command]
  if (!process.argv.includes('--quick')) {
    run('Rebuilding the packages', BASH, [join(TOOLS, 'rebuild.sh'), repo])
  }
  run('Building the editor', BASH, slot('bunx', 'vite', 'build', '--mode', 'local-app'), named)

  const now = new Date()
  const stamp = now.toISOString().replace(/\D/g, '').slice(0, 14)
  const id = `${stamp}-${randomUUID().slice(0, 4)}`
  const temp = join(paths.builds, `making-${id}`)
  try {
    cpSync(join(repo, 'dist-local-app'), join(temp, 'web'), { recursive: true })
    rmSync(join(repo, 'dist-local-app'), { recursive: true, force: true })
    const bundler = join(APP_DIR, 'lib', 'bundle-mcp.mjs')
    run('Building what Claude connects to', BASH, slot('node', bundler, repo, join(temp, 'mcp')), named)

    useIcon(join(temp, 'web'))
    say('- Checking the build...')
    const page = readFileSync(join(temp, 'web', 'index.html'), 'utf8')
    const entry = /src="(\/assets\/[^"]+\.js)"/.exec(page)?.[1]
    if (!entry || !existsSync(join(temp, 'web', entry))) throw new Error('The page has no script')
    run('Checking what Claude connects to', process.execPath, [
      join(APP_DIR, 'lib', 'check-mcp.mjs'), join(temp, 'mcp'), version
    ])
    buildLauncher()
    // Without them the build opens in a browser (`browsers.mjs`).
    const hasWindow = knowsWindow(join(temp, 'web'))
    if (hasWindow) buildWindow()
    writeFileSync(join(temp, 'build.json'), JSON.stringify({ id, version, repo, builtAt: now.toISOString(), hasWindow }, null, 2))
    renameSync(temp, join(paths.builds, id))
  } catch (error) {
    rmSync(temp, { recursive: true, force: true })
    throw error
  }
  putInUse(id, version)
}

/** Every file of `folder` with its size, by name. */
const filesOf = (folder) =>
  readdirSync(folder, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => join(entry.parentPath, entry.name))
    .map((path) => [path.slice(folder.length + 1), statSync(path).size])
    .sort(([a], [b]) => (a < b ? -1 : 1))

/** Puts a finished build of another copy in use here. The launcher is made for this copy, with its names. */
function take(from) {
  const { id, version, hasWindow } = JSON.parse(readFileSync(join(from, 'build.json'), 'utf8'))
  const wanted = readVersion()
  if (version !== wanted) throw new Error(`That build is version ${version}, but version.json says ${wanted}`)
  if (!/^[\w-]+$/.test(id) || currentBuild()?.id === id) throw new Error(`Build ${id} is in use here already`)
  const temp = join(paths.builds, `making-${id}`)
  try {
    rmSync(temp, { recursive: true, force: true })
    cpSync(from, temp, { recursive: true })
    if (!isDeepStrictEqual(filesOf(temp), filesOf(from))) throw new Error('The build did not arrive whole')
    run('Checking what Claude connects to', process.execPath, [
      join(APP_DIR, 'lib', 'check-mcp.mjs'), join(temp, 'mcp'), version
    ])
    buildLauncher()
    if (hasWindow) buildWindow()
    rmSync(join(paths.builds, id), { recursive: true, force: true })
    renameSync(temp, join(paths.builds, id))
  } catch (error) {
    rmSync(temp, { recursive: true, force: true })
    throw error
  }
  putInUse(id, version)
}

function putInUse(id, version) {
  const previous = currentBuild()?.id ?? null
  setCurrent(id, previous)
  removeOldBuilds([id, previous])
  const size = readdirSync(join(paths.builds, id), { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .reduce((sum, entry) => sum + statSync(join(entry.parentPath, entry.name)).size, 0)
  say(`Build ${id}, version ${version}, is ready (${Math.round(size / 1e6)} MB). It is used the next time the app starts.`)
}

function goBack() {
  const { id, previous } = JSON.parse(readFileSync(paths.current, 'utf8'))
  if (!previous || !existsSync(join(paths.builds, previous))) throw new Error('There is no earlier build')
  const version = buildVersion(join(paths.builds, previous))
  const file = existsSync(paths.version) ? readFileSync(paths.version) : null
  writeVersion(version)
  try {
    setCurrent(previous, id)
  } catch (error) {
    if (file) writeFileSync(paths.version, file)
    throw error
  }
  say(`Back to build ${previous}, version ${version}. It is used the next time the app starts.`)
}

try {
  ensureDataDir()
  const taken = process.argv.indexOf('--take')
  if (process.argv.includes('--back')) goBack()
  else if (taken > 0) take(resolve(process.argv[taken + 1] ?? ''))
  else build()
} catch (error) {
  console.error(`\n${error.message}\n\nNothing was changed: the app keeps the build it had.`)
  process.exitCode = 1
}
