// Makes a copy of Emboss to give to friends: a folder and a zip that run on another Windows PC with
// nothing installed, and the prompt that has a friend's Claude set it up.  node build-friends.mjs [--out <folder>]
// It takes the editor from the build in use, so run  node build.mjs  first. Nothing of this PC or
// its owner goes in: files are named one by one, and the result is searched before it counts.
import { spawnSync } from 'node:child_process'
import {
  copyFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync,
  rmSync, statSync, writeFileSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'

import { checkFriendsCopy, ownTexts, problemsIn } from './lib/check-friends.mjs'
import { APP_DIR, config, currentBuild } from './lib/config.mjs'
import { makeLauncher } from './lib/make-launcher.mjs'
import { ownProgram } from './lib/own-window.mjs'
import { filesIn, mustBeWhole } from './lib/whole-files.mjs'

/**
 * What the copy is told; its ports differ from the owner's, so both can run on one PC. Its data is
 * in the friend's home folder, which programs started by the Claude desktop app see as it is.
 */
const FRIENDS_CONFIG = {
  build: 'build',
  homeFolder: '.emboss',
  oldLocalFolder: 'Emboss',
  appPort: 1494,
  mcpPort: 7694,
  designs: ['~/Emboss designs'],
  icon: 'icon/emboss-2.ico',
  appId: 'Emboss.Friends.2'
}
/** Goes beside the zip, not in it: a friend pastes it into Claude Code. */
const PROMPT = 'Setup prompt.txt'
/**
 * What runs, the same files as here to the byte: `config.json` alone makes a copy the owner's or a
 * friend's.
 */
const LIBRARIES = [
  'browsers', 'carry-over', 'carry-page', 'chromium', 'config', 'editor', 'errors', 'farewell', 'firefox', 'first-answers', 'given', 'guard', 'hidden', 'launcher', 'link', 'open',
  'other-copy', 'own-window', 'private-hosts', 'profiles', 'remove-folder', 'server', 'static-files', 'take-over', 'window'
]
/** Licences in the window's folder, which go where the others are, under these names. */
const WINDOW_LICENCES = { 'LICENSE.electron.txt': 'Window (Electron).txt', 'LICENSES.chromium.html': 'Window (Chromium).html' }
const say = (text) => console.log(text)

/** The folder the copy goes in, `dist/` unless `--out` names another. */
function outFolder() {
  const args = process.argv.slice(2)
  if (args.length === 0) return join(APP_DIR, 'dist')
  if (args.length === 2 && args[0] === '--out' && args[1]) return resolve(args[1])
  throw new Error('Use: node build-friends.mjs [--out <folder>]')
}

/** The licence of Emboss and OpenPencil, which the build carries at the head of its notices. */
function embossLicence(notices) {
  const licence = /```text\r?\n(MIT License[\s\S]*?)```/.exec(notices)?.[1]
  if (!licence?.includes('OpenPencil contributors')) {
    throw new Error('The build\'s THIRD-PARTY-NOTICES.md does not start with OpenPencil\'s licence')
  }
  return `Emboss is based on OpenPencil. Its licence, which covers Emboss too:\n\n${licence}`
}

/** Emboss's own window, for a build that works in it; the licences of its parts go to the others. */
function copyWindow(copy) {
  const from = dirname(ownProgram())
  if (!existsSync(ownProgram())) throw new Error('This build has a window of its own, which is missing. Run: node build.mjs')
  say('- Copying the window...')
  for (const [name, place] of Object.entries(WINDOW_LICENCES)) {
    if (!existsSync(join(from, name))) throw new Error(`The window has no ${name}. Run: node build.mjs`)
    copyFileSync(join(from, name), join(copy, 'licences', place))
  }
  cpSync(from, join(copy, 'app', 'window'), { recursive: true, filter: (path) => !(basename(path) in WINDOW_LICENCES) })
}

/** For Notepad on older Windows. */
const windowsLines = (text) => text.replace(/\r?\n/g, '\r\n')

function fill(copy, build, work) {
  const app = join(copy, 'app')
  const friends = join(APP_DIR, 'friends')
  for (const folder of ['lib', 'icon', 'runtime', 'build']) mkdirSync(join(app, folder), { recursive: true })
  mkdirSync(join(copy, 'licences'))

  say('- Copying the editor...')
  cpSync(join(build.dir, 'web'), join(app, 'build', 'web'), {
    recursive: true,
    // Vite's list of its source files; the server does not serve it either.
    filter: (path) => !basename(path).startsWith('.') && basename(path) !== '_redirects'
  })
  writeFileSync(join(app, 'build', 'build.json'), JSON.stringify({ id: build.id, version: build.version, hasWindow: build.hasWindow }))
  if (build.hasWindow) copyWindow(copy)

  say('- Copying what Claude connects to...')
  const connector = join(build.dir, 'mcp')
  const notices = join(connector, 'THIRD-PARTY-NOTICES.md')
  if (!existsSync(join(connector, 'server.mjs')) || !existsSync(notices)) {
    throw new Error('The build has no connection to Claude, or not its licences. Run: node build.mjs')
  }
  mkdirSync(join(app, 'build', 'mcp'))
  for (const name of readdirSync(connector).filter((file) => /\.(?:mjs|wasm)$/.test(file))) {
    copyFileSync(join(connector, name), join(app, 'build', 'mcp', name))
  }
  copyFileSync(join(APP_DIR, 'mcp.mjs'), join(app, 'mcp.mjs'))
  // The build's own number: the file beside this script may have been raised since.
  writeFileSync(join(app, 'version.json'), `{ "version": "${build.version}" }\n`)

  say('- Copying the helper and Node.js...')
  for (const name of LIBRARIES) copyFileSync(join(APP_DIR, 'lib', `${name}.mjs`), join(app, 'lib', `${name}.mjs`))
  copyFileSync(process.execPath, join(app, 'runtime', 'node.exe'))
  copyFileSync(config.icon, join(app, FRIENDS_CONFIG.icon))
  copyFileSync(join(APP_DIR, 'make-shortcut.ps1'), join(app, 'make-shortcut.ps1'))
  writeFileSync(join(app, 'config.json'), `${JSON.stringify(FRIENDS_CONFIG, null, 2)}\n`)

  const editorNotices = readFileSync(join(build.dir, 'web', 'THIRD-PARTY-NOTICES.md'), 'utf8')
  const licences = {
    'Emboss.txt': embossLicence(editorNotices),
    'Parts of the editor.txt': editorNotices,
    'Parts of the connection to Claude.txt': readFileSync(notices, 'utf8'),
    'Node.js.txt': readFileSync(join(friends, 'node-licence.txt'), 'utf8')
  }
  for (const [name, text] of Object.entries(licences)) {
    writeFileSync(join(copy, 'licences', name), windowsLines(text))
  }
  for (const name of ['READ ME.txt', 'Set up icon and links.cmd', 'Remove links.cmd']) {
    writeFileSync(join(copy, name), windowsLines(readFileSync(join(friends, name), 'utf8')))
  }

  say('- Making the launcher...')
  const program = makeLauncher(join(work, 'launcher'), config.icon, {
    Node: 'app\\runtime\\node.exe',
    Icon: '',
    AppId: FRIENDS_CONFIG.appId,
    AppFolder: 'app',
    HomeFolder: FRIENDS_CONFIG.homeFolder
  })
  copyFileSync(program, join(copy, 'Emboss.exe'))
}

/** Zips the folder with the `tar` that is part of Windows, into a file beside it, and counts what is in it. */
function zip(copy, file) {
  const tar = join(process.env.SystemRoot, 'System32', 'tar.exe')
  const run = (args) => {
    // Told where to work instead of given paths: it misreads letters Windows' own code page lacks.
    const cwd = dirname(copy)
    const result = spawnSync(tar, args, { cwd, encoding: 'utf8', maxBuffer: 1e8, windowsHide: true })
    if (result.status !== 0) throw new Error(`Zipping failed: ${result.stderr || result.error}`)
    return result.stdout
  }
  run(['-a', '-cf', basename(file), basename(copy)])
  const inside = run(['-tf', basename(file)]).split(/\r?\n/).filter((name) => name && !name.endsWith('/'))
  const { count } = measure(copy)
  if (inside.length !== count) throw new Error(`The zip has ${inside.length} files instead of ${count}`)
}

/** The programs of the copy and what they need to run. */
function programs(build) {
  const window = build.hasWindow ? filesIn(dirname(ownProgram())).filter((name) => !(name in WINDOW_LICENCES)) : []
  return ['Emboss.exe', join('app', 'runtime', 'node.exe'), ...window.map((name) => join('app', 'window', name))]
}

function measure(folder) {
  const files = readdirSync(folder, { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile())
  const size = files.reduce((sum, entry) => sum + statSync(join(entry.parentPath, entry.name)).size, 0)
  return { count: files.length, size }
}

function replace(from, to) {
  rmSync(to, { recursive: true, force: true })
  renameSync(from, to)
}

function build() {
  const current = currentBuild()
  if (!current) throw new Error('There is no build yet. Run: node build.mjs')
  const out = outFolder()
  mkdirSync(out, { recursive: true })
  const making = mkdtempSync(join(out, 'making-'))
  const work = mkdtempSync(join(tmpdir(), 'emboss-friends-'))
  try {
    const copy = join(making, 'Emboss')
    const archive = join(making, 'Emboss.zip')
    const prompt = join(making, PROMPT)
    fill(copy, current, work)
    mustBeWhole(copy, programs(current))
    say('- Looking for anything of this PC...')
    const texts = ownTexts()
    writeFileSync(prompt, windowsLines(readFileSync(join(APP_DIR, 'friends', PROMPT), 'utf8')))
    const problems = [
      ...checkFriendsCopy(copy, texts),
      ...problemsIn(readFileSync(prompt), texts).map((problem) => `${PROMPT}: holds ${problem}`)
    ]
    if (problems.length > 0) throw new Error(`Not fit to give away:\n${problems.slice(0, 40).join('\n')}`)
    say('- Zipping...')
    zip(copy, archive)
    // File names and notes stand in a zip as they are.
    const inZip = problemsIn(readFileSync(archive), texts, true)
    if (inZip.length > 0) throw new Error(`Not fit to give away: the zip holds ${inZip.join(', ')}`)
    // Virus protection can take its time.
    mustBeWhole(copy, programs(current))
    const { count, size } = measure(copy)
    const mb = (bytes) => `${Math.round(bytes / 1e6)} MB`
    const zipped = statSync(archive).size
    replace(copy, join(out, 'Emboss'))
    replace(archive, join(out, 'Emboss.zip'))
    replace(prompt, join(out, PROMPT))
    say(`Ready from build ${current.id}, version ${current.version}: ${count} files, ${mb(size)}; zip ${mb(zipped)}. Send ${join(out, 'Emboss.zip')} and the text of ${PROMPT}`)
  } finally {
    rmSync(making, { recursive: true, force: true })
    rmSync(work, { recursive: true, force: true })
  }
}

try {
  build()
} catch (error) {
  console.error(`\n${error.message}\n\nNo copy was made; an earlier one is unchanged.`)
  process.exitCode = 1
}
