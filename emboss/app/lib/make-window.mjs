// Makes the program that shows Emboss in a window of its own (sources in `launcher/window/`): the
// Electron runtime under our name, with our icon and version, and without what it does not need.
//   node lib/make-window.mjs <new folder>
import { spawnSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { extname, join } from 'node:path'
import { pathToFileURL } from 'node:url'

import { APP_DIR } from './config.mjs'
import { readVersion } from './version.mjs'

/** The one place that says where the runtime comes from. It is only read. */
const RUNTIME = join(APP_DIR, '..', '..', 'overarch', 'shell', 'runtime')

const SOURCES = join(APP_DIR, 'launcher', 'window')
const ICON = join(APP_DIR, 'icon', 'emboss-2.ico')
const LANGUAGE = 'en-US.pak'
/** Without one of these it does not start, or not as it should. */
const NEEDED = [
  'chrome_100_percent.pak', 'chrome_200_percent.pak', 'd3dcompiler_47.dll', 'dxcompiler.dll', 'ffmpeg.dll',
  'icudtl.dat', 'resources.pak', 'snapshot_blob.bin', 'v8_context_snapshot.bin', 'vk_swiftshader.dll',
  'vk_swiftshader_icd.json', 'vulkan-1.dll', 'LICENSES.chromium.html', join('locales', LANGUAGE)
]
/** What else comes along: a newer runtime may have more libraries. */
const PARTS = new Set(['.bin', '.dat', '.dll', '.pak'])
const LICENCE = 'LICENSE.electron.txt'
/** Under this name in the runtime as its makers hand it out. */
const LICENCES = [LICENCE, 'LICENSE']

/** Switches inside the program file: each is a letter after this mark, '1' for on. */
const FUSE_MARK = 'dL7pKGdnNz796PbbjQWNKmHXBZaB9tsX'
const FUSES_OFF = { 'run as Node': 0, NODE_OPTIONS: 2, 'inspect from the command line': 3, 'more rights for file pages': 7 }

const stop = (sentence) => {
  throw new Error(`Emboss's window was not made: ${sentence}`)
}

/** The program file of the runtime and the version it says it is, whatever its name is. */
function findProgram(runtime) {
  if (!existsSync(runtime)) stop(`the runtime's folder ${runtime} is not there.`)
  for (const name of readdirSync(runtime)) {
    if (extname(name).toLowerCase() !== '.exe') continue
    const bytes = readFileSync(join(runtime, name))
    const at = bytes.indexOf('Electron v')
    const version = at < 0 ? null : /^Electron v(\d+\.\d+\.\d+)\0/.exec(bytes.subarray(at, at + 40).toString('latin1'))
    if (version) return { bytes, electron: version[1] }
  }
  stop(`no program of Electron's is in ${runtime}.`)
}

function setFuses(bytes) {
  const at = bytes.indexOf(FUSE_MARK)
  if (at < 0 || bytes.indexOf(FUSE_MARK, at + 1) >= 0) {
    stop('the mark in front of the runtime\'s switches is not there exactly once, so they cannot be turned off.')
  }
  const [version, count] = bytes.subarray(at + FUSE_MARK.length)
  const first = at + FUSE_MARK.length + 2
  if (version !== 1 || count <= Math.max(...Object.values(FUSES_OFF))) {
    stop(`the runtime's switches are of another kind (version ${version}, ${count} of them) than this script knows.`)
  }
  for (const [name, index] of Object.entries(FUSES_OFF)) {
    const now = String.fromCharCode(bytes[first + index])
    if (now !== '0' && now !== '1') stop(`the runtime's switch "${name}" is neither on nor off.`)
    bytes[first + index] = '0'.charCodeAt(0)
  }
}

/** Our icon and texts, by Windows' own functions from Python; needed on the PC that builds and nowhere else. */
function brand(program, version) {
  const words = [join(SOURCES, 'build', 'brand.py'), program, ICON, version, `Made with Electron, see ${LICENCE}`]
  const { status, stdout, stderr, error } = spawnSync('python', words, { encoding: 'utf8', windowsHide: true })
  if (status !== 0) stop(`the program did not take our icon and texts:\n${error?.message ?? `${stdout}\n${stderr}`.trim()}`)
}

/** Fills the new folder `into` and says what is in it. */
export function makeWindow(into, { runtime = RUNTIME } = {}) {
  if (existsSync(into) && readdirSync(into).length > 0) stop(`${into} is not empty.`)
  const { bytes, electron } = findProgram(runtime)
  for (const file of NEEDED) if (!existsSync(join(runtime, file))) stop(`the runtime lacks ${file}.`)
  const licence = LICENCES.find((file) => existsSync(join(runtime, file))) ?? stop('the runtime lacks its licence.')
  const version = readVersion()

  mkdirSync(join(into, 'locales'), { recursive: true })
  const parts = readdirSync(runtime).filter((file) => PARTS.has(extname(file).toLowerCase()))
  for (const file of new Set([...parts, ...NEEDED])) copyFileSync(join(runtime, file), join(into, file))
  copyFileSync(join(runtime, licence), join(into, LICENCE))

  setFuses(bytes)
  const program = join(into, 'Emboss.exe')
  writeFileSync(program, bytes)
  brand(program, version)

  const own = join(into, 'resources', 'app')
  mkdirSync(own, { recursive: true })
  for (const file of readdirSync(SOURCES)) {
    if (file.endsWith('.cjs')) copyFileSync(join(SOURCES, file), join(own, file))
  }
  const about = JSON.parse(readFileSync(join(SOURCES, 'package.json'), 'utf8'))
  writeFileSync(join(own, 'package.json'), `${JSON.stringify({ ...about, version }, null, 2)}\n`)
  const files = readdirSync(into, { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile())
  const size = files.reduce((sum, entry) => sum + statSync(join(entry.parentPath, entry.name)).size, 0)
  return { version, electron, files: files.length, bytes: size }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  if (!process.argv[2]) stop('name the new folder it should go into.')
  const { version, electron, files, bytes } = makeWindow(process.argv[2])
  console.log(`Emboss's window ${version} on Electron ${electron}: ${files} files, ${Math.round(bytes / 1e6)} MB`)
}
