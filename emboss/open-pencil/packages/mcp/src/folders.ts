import { realpath, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, isAbsolute, join, parse, relative, resolve, sep } from 'node:path'

import { compact } from 'es-toolkit/array'

import { ifThere } from '@open-pencil/core/node/fs'
import { errorMessage } from '@open-pencil/std/errors'

/**
 * The folders file tools reach, with what stays shut inside them. Plain roots are the same without
 * the rest; `resolveSafePath` takes either.
 */
export interface FileFolders {
  /** Canonical folders. A relative path starts at the first. */
  folders: readonly string[]
  /**
   * Canonical folders nothing is read from or written to although one of `folders` holds them, such
   * as the app's own. One of `folders` below such a folder stays open.
   */
  closed?: readonly string[]
  /** What a refusal adds for whoever reads it: how a folder is added, and which one was left out. */
  hint?: string
}

/** The folders a server's owner lets sessions use beside its roots; see `ServerOptions`. */
export interface ChosenFolders {
  /** Whether a session may use the folder its connector was started in, as its header names it. */
  project?: boolean
  /** The folders the owner chose, asked anew for each call, so a change needs no restart. A refusal names why it threw. */
  more?: () => readonly string[]
  /** Folders that stay shut, such as the app's own with its keys. */
  closed?: readonly string[]
  /** Where the system keeps its own files, if not where this computer says; for tests. */
  places?: SystemPlaces
  /** How the owner adds a folder, in words a refusal can end with. */
  howToAdd?: string
}

const sameCase = (path: string) => (process.platform === 'win32' ? path.toLowerCase() : path)

/** Whether `path` is `folder` or lies in it. Both are whole, normalized paths. */
export function isWithin(path: string, folder: string): boolean {
  const [inner, outer] = [sameCase(path), sameCase(folder)]
  return inner === outer || inner.startsWith(outer.endsWith(sep) ? outer : outer + sep)
}

/** Where this account and the system keep their own files; tests name others. */
export interface SystemPlaces {
  env?: NodeJS.ProcessEnv
  home?: string
}

/** Windows' and this account's own folders, with what a refusal calls each. */
function systemFolders(env: NodeJS.ProcessEnv, home: string): Array<[string, string]> {
  const named: Array<[string | undefined, string]> = [
    [join(home, 'AppData'), "the programs' own data (AppData)"],
    [env.APPDATA, "the programs' own data (AppData)"],
    [env.LOCALAPPDATA, "the programs' own data (AppData)"],
    [env.SystemRoot, 'the Windows folder'],
    [env.ProgramFiles, 'the folder of installed programs'],
    [env['ProgramFiles(x86)'], 'the folder of installed programs'],
    [env.ProgramW6432, 'the folder of installed programs'],
    [env.ProgramData, "the programs' shared data"]
  ]
  return named.flatMap(([folder, name]) => (folder ? [[resolve(folder), name]] : []))
}

/** Why a folder can't be one that file tools reach, or null when it can. `folder` is canonical. */
export function folderRefusal(
  folder: string,
  { env = process.env, home = homedir() }: SystemPlaces = {}
): string | null {
  if (folder.startsWith('\\\\')) return 'it is on another computer'
  if (parse(folder).root === folder) return 'it is a whole drive'
  if (sameCase(folder) === sameCase(resolve(home))) return 'it is the whole home folder'
  if (isWithin(folder, home) && relative(home, folder).startsWith('.')) {
    return 'it holds settings and keys of this account'
  }
  if (isWithin(resolve(home), folder)) return 'it holds the whole home folder'
  for (const [system, name] of systemFolders(env, home)) {
    if (isWithin(folder, system)) return `it is in ${name}`
    if (isWithin(system, folder)) return `it holds ${name}`
  }
  return null
}

/** How a path to another computer starts, which Windows takes with either slash. */
const NETWORK_PATH = process.platform === 'win32' ? /^[\\/]{2}/ : /^\\\\/

/** The canonical path of a folder that file tools may reach; throws with the reason otherwise. */
export async function checkFolder(folder: string, places?: SystemPlaces): Promise<string> {
  if (!isAbsolute(folder)) throw new Error('it is not a whole path')
  // Told by its text alone: looking at a share connects to the computer it is on.
  if (NETWORK_PATH.test(folder)) throw new Error('it is on another computer')
  const real = await ifThere(realpath(folder))
  if (real === null) throw new Error('it is not there')
  if (!(await stat(real)).isDirectory()) throw new Error('it is not a folder')
  const refusal = folderRefusal(real, places)
  if (refusal) throw new Error(refusal)
  return real
}

/** The folders of a session: the server's roots, the one it was started in, and the chosen ones. */
export function sessionFolders(
  roots: readonly string[],
  chosen: ChosenFolders,
  project?: string
): () => Promise<FileFolders> {
  const closed = Promise.all(
    (chosen.closed ?? []).map(
      async (folder) => (await ifThere(realpath(folder))) ?? resolve(folder)
    )
  )
  const checked = async (folder: string): Promise<{ folder?: string; left?: string }> => {
    try {
      const real = await checkFolder(folder, chosen.places)
      if ((await closed).some((shut) => isWithin(real, shut))) {
        throw new Error("it is Emboss's own folder")
      }
      return { folder: real }
    } catch (error) {
      return { left: `"${folder}" is not used: ${errorMessage(error)}.` }
    }
  }
  // Once, so that a link put in its place later leads nowhere.
  const own = chosen.project && project ? checked(project) : Promise.resolve({})
  const chosenOnes = (): { listed: readonly string[]; unread?: string } => {
    try {
      return { listed: chosen.more?.() ?? [] }
    } catch (error) {
      return { listed: [], unread: errorMessage(error) }
    }
  }
  return async () => {
    const first: { folder?: string; left?: string } = await own
    const { listed, unread } = chosenOnes()
    const more = await Promise.all(listed.map(checked))
    const folders = compact([...roots, first.folder, ...more.map(({ folder }) => folder)])
    return {
      folders: [...new Set(folders)],
      closed: await closed,
      hint: compact([
        first.left && `This session's own folder ${first.left}`,
        unread && `The list of chosen folders could not be read: ${unread}.`,
        ...more.map(({ left }) => left && `The chosen folder ${left}`),
        chosen.howToAdd
      ]).join(' ')
    }
  }
}

/** Names of files that hold keys, whatever folder they are in; `env.png` is a layer's picture. */
const SECRET_NAMES = [
  /^\.?env(\.(?!(png|jpe?g|webp|svg)$).*)?$/,
  /\.env$/,
  /\.(pem|key|pfx|p12|ppk|kdbx|jks|keystore|token|secret)$/,
  /^(id_(rsa|dsa|ecdsa|ed25519)|(auth|access|api|client|bot)?[-_]?(token|secret|api[-_]?key|password)s?|credentials?|service[-_]?account)(\.(txt|json|ya?ml|toml|ini|bak))?$/
]
/** Names Windows gives to devices, with any ending: writing to one never makes a file. */
const DEVICE_NAME = /^(con|prn|aux|nul|com\d|lpt\d)(\..*)?$/i

/**
 * Throws for a path inside a folder that no design tool has business with: hidden files and
 * folders (`.env`, `.git`, `.claude`), keys, and names Windows reads as something else.
 */
function assertOrdinary(path: string, folder: string): void {
  const parts = compact(relative(folder, path).split(sep))
  const refuse = (why: string) => {
    throw new Error(`"${path}" is not opened: ${why}.`)
  }
  for (const part of parts) {
    if (part.startsWith('.')) refuse(`"${part}" is hidden, and such files hold settings and keys`)
    if (process.platform !== 'win32') continue
    if (part.includes(':') || /[. ]$/.test(part) || DEVICE_NAME.test(part)) {
      refuse(`Windows reads "${part}" as something other than a file of that name`)
    }
  }
  const name = parts.at(-1)?.toLowerCase()
  if (name && SECRET_NAMES.some((pattern) => pattern.test(name))) {
    refuse(`"${basename(path)}" is a name for keys and passwords`)
  }
}

/** Throws unless `path`, a canonical one, lies in one of the folders and is a file tools may use. */
export function assertReachable(
  path: string,
  { folders, closed = [], hint }: FileFolders,
  asked = path
): void {
  // The innermost one says how far the path is hidden below it.
  const [folder] = folders
    .filter((candidate) => isWithin(path, candidate))
    .toSorted((a, b) => b.length - a.length)
  if (folder === undefined) {
    const where = path === asked ? '' : `, which leads to "${path}"`
    throw new Error(
      compact([
        `Path is outside the allowed roots: "${asked}"${where}.`,
        `Files can be in ${folders.map((one) => `"${one}"`).join(', ')}, and in folders below.`,
        hint
      ]).join(' ')
    )
  }
  if (closed.some((shut) => isWithin(path, shut) && (folder === shut || !isWithin(folder, shut)))) {
    throw new Error(`"${asked}" is in Emboss's own folder, where tools open and write nothing.`)
  }
  assertOrdinary(path, folder)
}
