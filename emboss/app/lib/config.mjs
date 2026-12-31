// Where everything is. `config.json` names the repository and the ports; all that is made while
// building or running lives in `data/`. Trials set EMBOSS_CONFIG and EMBOSS_DATA instead. The copy for
// friends (`build-friends.mjs`) names a finished build and a data folder in their home folder.
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readdirSync, readFileSync } from 'node:fs'
import { homedir, userInfo } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

export const APP_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const configPath = resolve(process.env.EMBOSS_CONFIG || join(APP_DIR, 'config.json'))
export const CONFIG_FILE = configPath

function port(value, name) {
  if (!Number.isInteger(value) || value < 1024 || value > 65535)
    throw new Error(`${name} in config.json must be a whole number from 1024 to 65535`)
  return value
}

/** The folders a setting names; `~/` is this account's home folder. */
const foldersOf = (value, base) =>
  [value ?? []].flat().filter((folder) => typeof folder === 'string' && folder.trim()).map((folder) =>
    folder.startsWith('~/') ? join(homedir(), folder.slice(2)) : resolve(base, folder)
  )

function readConfig() {
  const raw = JSON.parse(readFileSync(configPath, 'utf8'))
  const base = dirname(configPath)
  const appPort = port(raw.appPort, 'appPort')
  const mcp = raw.mcp ?? true
  const mcpPort = mcp ? port(raw.mcpPort, 'mcpPort') : null
  if (appPort === mcpPort) throw new Error('appPort and mcpPort in config.json must differ')
  return {
    repo: raw.repo ? resolve(base, raw.repo) : null,
    /** A folder with a finished build, instead of the newest in `data/builds`. */
    build: raw.build ? resolve(base, raw.build) : null,
    /**
     * The data folder's name in this account's home folder, instead of `data/` in here. Not in
     * AppData: Windows gives programs that the Claude desktop app starts a private copy of what
     * they make there, so an Emboss Claude started and one the person did would not share it.
     */
    homeFolder: raw.homeFolder ?? null,
    /** Where a copy kept its data before, in local app data; taken over once (`take-over.mjs`). */
    oldLocalFolder: raw.oldLocalFolder ?? null,
    appPort,
    mcp,
    mcpPort,
    /** Where designs are kept; Claude always reaches these. The first is made when it is missing. */
    designs: foldersOf(raw.designs, base),
    /** Whether a Claude session also uses the project folder it was started in; `false` turns it off. */
    projectFolder: raw.projectFolder ?? true,
    /** The browser to open Emboss in, instead of its own window (`browsers.mjs`). */
    browser: raw.browser ?? raw.edge ?? null,
    icon: resolve(base, raw.icon ?? 'icon/emboss-2.ico'),
    // Windows groups and remembers taskbar buttons by this name.
    appId: raw.appId ?? 'Emboss.App.2',
    // Milliseconds; only trials change them.
    lingerMs: raw.lingerMs ?? 20_000,
    startGraceMs: raw.startGraceMs ?? 120_000,
    claudeIdleMs: raw.claudeIdleMs ?? 10 * 60_000,
    leaveMs: raw.leaveMs ?? 30_000
  }
}

export const config = readConfig()

/**
 * Further folders the owner lets Claude use, "folders" in `config.json`. Read again for each call,
 * so a new one counts at once. It throws while the file cannot be read, which the MCP server says in
 * a refusal; which of them are too wide is the server's to say too (`packages/mcp/src/folders.ts`).
 */
export const moreFolders = () =>
  foldersOf(JSON.parse(readFileSync(configPath, 'utf8')).folders, dirname(configPath))

/** What Claude hears, and tells the owner, when a file lies outside the folders. */
export const HOW_TO_ADD_A_FOLDER =
  `Only the owner adds a folder: in "folders" in ${configPath}, such as ` +
  '"folders": ["D:/games/art"]. It counts from the next call. Ask them rather than changing it.'

/** `Emboss.exe` works this out the same way and says it in EMBOSS_DATA. */
function dataFolder() {
  if (process.env.EMBOSS_DATA) return process.env.EMBOSS_DATA
  return config.homeFolder ? join(homedir(), config.homeFolder) : join(APP_DIR, 'data')
}
export const DATA_DIR = resolve(dataFolder())
/** The data folder of an earlier version, or null. Trials with a folder of their own have none. */
export const OLD_DATA_DIR = config.oldLocalFolder && DATA_DIR === join(homedir(), config.homeFolder ?? '')
  ? join(process.env.LOCALAPPDATA || join(homedir(), 'AppData', 'Local'), config.oldLocalFolder)
  : null
export const ORIGIN = `http://127.0.0.1:${config.appPort}`

export const paths = {
  /** Emboss's version number, the only place it is written by hand (`version.mjs`). */
  version: join(dirname(configPath), 'version.json'),
  /** Lies here when whoever set this copy up turned the first start's offer to connect an AI off. */
  aiSetupOff: join(dirname(configPath), 'ai-setup-off'),
  builds: join(DATA_DIR, 'builds'),
  current: join(DATA_DIR, 'builds', 'current.json'),
  /** Which browser and which profile folder Emboss runs in (`profiles.mjs`). */
  browser: join(DATA_DIR, 'browser.json'),
  /** The same again, for when that one is lost or damaged. */
  browserCopy: join(DATA_DIR, 'browser-copy.json'),
  /** The only profile of a copy from before 1.2.0. */
  edgeProfile: join(DATA_DIR, 'edge-profile'),
  run: join(DATA_DIR, 'run'),
  token: join(DATA_DIR, 'run', 'token'),
  discovery: join(DATA_DIR, 'run', 'mcp.json'),
  mcpSettings: join(DATA_DIR, 'run', 'mcp-settings.json'),
  serving: join(DATA_DIR, 'run', 'serving.json'),
  /** What Claude hears at first, for each build, so that this needs no server (`first-answers.mjs`). */
  firstAnswers: join(DATA_DIR, 'run', 'first-answers'),
  /** What the editor without a window had open, for whichever editor starts next (`editor.mjs`). */
  openDocuments: join(DATA_DIR, 'run', 'open-documents.json'),
  /** The files the person started Emboss with, and documents Claude used, newest first (`given.mjs`). */
  givenFiles: join(DATA_DIR, 'run', 'given-files.json'),
  /** Lies here while the browser profile has only been used without a window. */
  noWindowYet: join(DATA_DIR, 'run', 'no-window-yet'),
  /** When Emboss's own window could not start, and why (`own-window.mjs`). */
  windowFailed: join(DATA_DIR, 'run', 'window-failed.json'),
  /** The process id of the window opened last. */
  windowPid: join(DATA_DIR, 'run', 'window-pid'),
  /** Lies here once the person heard that the browser with their data is gone (`carry-over.mjs`). */
  withoutOld: join(DATA_DIR, 'run', 'without-old-data'),
  /** Its date tells every running `mcp.mjs` to end, so that an update can replace the folder. */
  endConnectors: join(DATA_DIR, 'run', 'end-connectors'),
  logs: join(DATA_DIR, 'logs'),
  serverLog: join(DATA_DIR, 'logs', 'server.log')
}

/** What builds from before they recorded their version showed, without its "beta". */
const FIRST_VERSION = '0.19.0'

function readRecord(dir) {
  try {
    return JSON.parse(readFileSync(join(dir, 'build.json'), 'utf8'))
  } catch (error) {
    if (error.code !== 'ENOENT') console.error(`${dir}: build.json could not be read: ${error.message}`)
    return null
  }
}

/** The version a build was made as. */
export const buildVersion = (dir) => readRecord(dir)?.version ?? FIRST_VERSION

/**
 * The build in use, or null before the first one: `{ id, dir, version, needsWindow, hasWindow }`. The
 * editor of a build from before they recorded their version works in its window only. `hasWindow` is
 * for one whose page has the buttons of a window of Emboss's own; others need a browser's.
 */
export function currentBuild() {
  try {
    const from = config.build ? join(config.build, 'build.json') : paths.current
    const { id } = JSON.parse(readFileSync(from, 'utf8'))
    const dir = config.build ?? join(paths.builds, id)
    if (!existsSync(join(dir, 'web', 'index.html'))) return null
    const record = readRecord(dir)
    return { id, dir, version: record?.version ?? FIRST_VERSION, needsWindow: record !== null && record.version === undefined, hasWindow: record?.hasWindow === true }
  } catch (error) {
    if (error.code !== 'ENOENT') console.error(`The record of the build in use could not be read: ${error.message}`)
    return null
  }
}

/** This account for `icacls`: by its id, since a name alone is not always found (work accounts). */
function accountName(system) {
  const { stdout } = spawnSync(join(system, 'whoami.exe'), ['/user', '/fo', 'csv', '/nh'], {
    encoding: 'latin1',
    windowsHide: true
  })
  const id = /"(S-1-[\d-]+)"\s*$/.exec(stdout ?? '')?.[1]
  return id ? `*${id}` : userInfo().username
}

/**
 * Makes `data/`, readable by this Windows account alone: it holds the token and the browser profile.
 * Nothing goes in before that worked, so an empty one is where it failed, and is tried again.
 */
export function ensureDataDir() {
  mkdirSync(DATA_DIR, { recursive: true })
  if (readdirSync(DATA_DIR).length === 0) {
    if (process.platform === 'win32') {
      const full = ':(OI)(CI)F'
      const system = join(process.env.SystemRoot || 'C:\\Windows', 'System32')
      const args = [DATA_DIR, '/inheritance:r', '/grant:r', `${accountName(system)}${full}`]
      const result = spawnSync(join(system, 'icacls.exe'), [...args, `*S-1-5-18${full}`, `*S-1-5-32-544${full}`], {
        windowsHide: true
      })
      if (result.status !== 0) throw new Error('Could not make the data folder private')
    }
  }
  const own = [config.build ? [] : paths.builds, paths.run, paths.logs].flat()
  for (const dir of own) mkdirSync(dir, { recursive: true })
}
