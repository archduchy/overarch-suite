// What Emboss opens in: its own window (`own-window.mjs`), or the browser named in config.json. When the
// own window is missing or cannot start, it is a browser on this PC, the person's default one first.
// Nothing here changes that. Chromium-based ones (Chrome, Brave and others) and Firefox with its
// relatives can show Emboss. Microsoft Edge never does: what it kept from before is only copied.
import { execFile } from 'node:child_process'
import { existsSync, readdirSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'

import { config } from './config.mjs'
import { StartError } from './errors.mjs'
import { launcherFor } from './launcher.mjs'
import { isOwn, OWN_ID, ownProgram, ownWindow } from './own-window.mjs'

const LOOKUP_MS = 30_000
/** What the file of a browser says about its name. */
const KNOWN = {
  arc: 'Arc', brave: 'Brave', chrome: 'Google Chrome', chromium: 'Chromium', firefox: 'Firefox',
  floorp: 'Floorp', librewolf: 'LibreWolf', mullvadbrowser: 'Mullvad Browser', opera: 'Opera', vivaldi: 'Vivaldi',
  waterfox: 'Waterfox', zen: 'Zen Browser'
}

/** Names of what is not a browser to choose: ours, and the one that has data from before 1.5.0. */
const EDGE = 'edge'
const NOT_CHOSEN = { [OWN_ID]: 'Emboss', [EDGE]: 'Microsoft Edge' }

/** For people, from what `describeBrowser` calls it. */
export const nameOf = (id) => NOT_CHOSEN[id] ?? KNOWN[id] ?? id

/** Never started, in any edition and whatever names it. */
export const isEdge = (exe) => /^msedge/i.test(basename(exe ?? ''))
/** Our own window, of any copy: it looks like Chromium, but opens nothing without its order. */
const isOurs = (exe) => /^emboss\.exe$/i.test(basename(exe ?? ''))

/**
 * Whether this may be started. A record can name one that may not, when a server from before 1.5.0
 * made it and still runs.
 */
export const canStart = (browser) =>
  Boolean(browser?.exe) && !isEdge(browser.exe) && isOurs(browser.exe) === isOwn(browser)

const list = (folder) => {
  try {
    return readdirSync(folder)
  } catch (error) {
    if (error.code !== 'ENOENT') console.error(`${folder} could not be read: ${error.message}`)
    return []
  }
}

/** 'chromium', 'firefox', or null for a program that is neither, told by the files beside it. */
export function engineOf(exe) {
  const folder = dirname(exe)
  const names = list(folder)
  // Tor Browser goes its own way to every address, which this PC's own cannot be reached by.
  if (names.includes('TorBrowser')) return null
  if (names.includes('xul.dll') && names.includes('omni.ja')) return 'firefox'
  // A program made with Electron has the same files, and opens nothing it is told to.
  if (list(join(folder, 'resources')).some((name) => /^(app|((default_)?app|electron)\.asar)$/i.test(name))) return null
  // Chromium keeps its parts in a folder named after its version.
  const inside = names.filter((name) => /^\d+(\.\d+){2,3}$/.test(name)).flatMap((name) => list(join(folder, name)))
  return [...names, ...inside].some((name) => /_100_percent\.pak$/i.test(name)) ? 'chromium' : null
}

/** What Emboss needs to know of the browser at `path`, or null when it cannot show Emboss. */
export function describeBrowser(path) {
  if (!path || !existsSync(path) || isEdge(path) || isOurs(path)) return null
  // Opera names a program that only starts the real one.
  const opera = join(dirname(path), 'opera.exe')
  const exe = /[\\/]launcher\.exe$/i.test(path) && existsSync(opera) ? opera : path
  const engine = engineOf(exe)
  if (!engine) return null
  const file = basename(exe).replace(/\.exe$/i, '')
  const id = file.toLowerCase().replace(/[^a-z0-9]/g, '') || 'browser'
  return { id: Object.hasOwn(NOT_CHOSEN, id) ? `${id}browser` : id, name: KNOWN[id] ?? file, engine, exe }
}

/** The launcher asks Windows, since this program cannot: `default<tab>path`, `installed<tab>path`. */
function askWindows() {
  const launcher = launcherFor('--browsers')
  if (!launcher) return Promise.resolve('')
  return new Promise((done) =>
    execFile(launcher, ['--browsers'], { windowsHide: true, timeout: LOOKUP_MS }, (_, text) => done(text ?? ''))
  )
}

/** The best known ones that are where they usually are, for when Windows gave no answer. */
export const usualPlaces = () =>
  [
    'Google\\Chrome\\Application\\chrome.exe',
    'BraveSoftware\\Brave-Browser\\Application\\brave.exe',
    'Vivaldi\\Application\\vivaldi.exe',
    'Programs\\Opera\\opera.exe',
    'Mozilla Firefox\\firefox.exe'
  ].flatMap((place) =>
    ['ProgramFiles', 'ProgramFiles(x86)', 'LOCALAPPDATA']
      .map((name) => process.env[name] && join(process.env[name], place))
      .filter((path) => path && existsSync(path))
  )

/** Trials say what is on the PC: `{ "default": path or null, "installed": [paths], "window": path }`. */
const givenPC = () => process.env.EMBOSS_BROWSERS && JSON.parse(process.env.EMBOSS_BROWSERS)

async function lookUp() {
  const given = givenPC()
  if (given) return given
  const lines = (await askWindows()).split(/\r?\n/).map((line) => line.split('\t'))
  const paths = (kind) => lines.filter(([word, path]) => word === kind && path).map(([, path]) => path)
  return { default: paths('default')[0] ?? null, installed: lines.length > 1 ? paths('installed') : usualPlaces() }
}

/**
 * `wanted` is what to open Emboss in, `all` everything on this PC that could. `inUse` is the browser
 * that has Emboss's data now, which goes on when the default cannot show Emboss. `hasWindow` says
 * whether the build works in Emboss's own window.
 */
export async function chooseBrowser(inUse = null, { hasWindow = false } = {}) {
  const given = givenPC()
  const program = hasWindow ? (given ? given.window : ownProgram()) : null
  const own = ownWindow(program)
  // Most starts: no need to ask Windows for browsers.
  if (own && !config.browser && (!inUse || isOwn(inUse) || inUse.id === EDGE)) return { wanted: own, all: [own] }
  const found = await lookUp()
  const all = []
  const before = isOwn(inUse) ? null : inUse
  for (const path of [config.browser, found.default, before?.exe, ...(found.installed ?? [])]) {
    const browser = describeBrowser(path)
    if (browser && !all.some(({ exe }) => exe.toLowerCase() === browser.exe.toLowerCase())) all.push(browser)
  }
  const at = (path) => {
    const exe = describeBrowser(path)?.exe.toLowerCase()
    return all.find((browser) => browser.exe.toLowerCase() === exe)
  }
  const wanted =
    at(config.browser) ??
    own ??
    at(found.default) ??
    at(before?.exe) ??
    all.find(({ id }) => id === before?.id) ??
    all.find(({ engine }) => engine === 'chromium') ??
    all[0] ??
    // It could not open lately, but there is nothing else.
    ownWindow(program, { evenIfFailed: true })
  if (!wanted) {
    throw new StartError(
      "Emboss's own window is missing, and Emboss found no browser on this PC that it works with. " +
        'Put the whole Emboss folder in its place again, or install a browser such as Chrome, Brave or ' +
        'Firefox. Then open Emboss again.'
    )
  }
  return { wanted, all: own ? [...all, own] : all }
}
