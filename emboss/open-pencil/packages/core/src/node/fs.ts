import { chmod, link, lstat, open, realpath, rename, unlink, writeFile } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'

import { randomHex, randomIndex } from '@open-pencil/std/random'

export interface AtomicWriteOptions {
  /** The file's mode; an existing file otherwise keeps its own, and a new one gets the default. */
  mode?: number
  /**
   * What a symlink at `path` gets. `replace`, the default, puts the new file where the link was,
   * as a rename does, so a file kept under a root is never written outside it through a planted
   * link. `follow` writes the file the link points at, as a document saved in place should.
   */
  symlink?: 'follow' | 'replace'
  /**
   * What a file already at `path` gets. `refuse` leaves it and fails with `EEXIST`, also when it
   * came while the new one was being written.
   */
  existing?: 'replace' | 'refuse'
  /** Fails where the directory takes no new files, rather than writing the old one in place. */
  neverInPlace?: boolean
}

/** Whether `error` is a file system error with one of `codes`, such as `ENOENT`. */
export function hasCode(error: unknown, ...codes: string[]): boolean {
  return error instanceof Error && 'code' in error && codes.includes(String(error.code))
}

/** What `lookup` finds, or null when nothing is at its path; any other failure is thrown. */
export async function ifThere<T>(lookup: Promise<T>): Promise<T | null> {
  try {
    return await lookup
  } catch (error) {
    if (hasCode(error, 'ENOENT')) return null
    throw error
  }
}

async function resolveTarget(path: string): Promise<string> {
  try {
    return await realpath(path)
  } catch (error) {
    if (hasCode(error, 'ENOENT')) return path
    throw error
  }
}

/** The mode of the regular file at `path`, which a symlink or a missing file does not have. */
async function fileMode(path: string): Promise<number | undefined> {
  try {
    const stats = await lstat(path)
    return stats.isFile() ? stats.mode & 0o7777 : undefined
  } catch (error) {
    if (hasCode(error, 'ENOENT')) return undefined
    throw error
  }
}

/** How long to wait before each new try to replace a file that is in use, in milliseconds. */
const IN_USE_RETRIES = [10, 26, 50, 100, 250, 500]

/**
 * Renames `from` over `to`. Windows refuses that while another program, such as a virus scanner,
 * or another write has `to` open, so there it is tried again for about a second and then fails.
 */
async function replaceFile(from: string, to: string): Promise<void> {
  for (const wait of process.platform === 'win32' ? IN_USE_RETRIES : []) {
    try {
      await rename(from, to)
      return
    } catch (error) {
      if (!hasCode(error, 'EPERM', 'EACCES', 'EBUSY')) throw error
      // Up to half as long again, so writes that met once do not meet each time.
      await delay(wait + randomIndex(wait / 2 + 1))
    }
  }
  await rename(from, to)
}

/** Gives `from` the name `to` unless something has it, which fails with `EEXIST`. */
async function placeNewFile(from: string, to: string): Promise<void> {
  try {
    await link(from, to)
  } catch (error) {
    if (hasCode(error, 'EEXIST')) throw error
    // A drive without hard links, such as a memory stick: the name is taken first, and given up
    // again when the file cannot follow.
    await (await open(to, 'wx')).close()
    try {
      await replaceFile(from, to)
    } catch (failure) {
      await unlink(to).catch((left) => {
        throw new AggregateError([failure, left], `An empty file was left at ${to}`)
      })
      throw failure
    }
    return
  }
  await unlink(from).catch((cause) => {
    throw new Error(`${to} was written, but its working copy ${from} could not be removed`, {
      cause
    })
  })
}

/**
 * Writes `data` to `path` all at once: into a new file beside it, which then replaces it, so a
 * reader never sees half a file and a failed write leaves the old one. An existing file in a
 * directory that takes no new files is written in place, where a failed write does leave half a
 * file.
 */
export async function writeFileAtomic(
  path: string,
  data: string | Uint8Array,
  options: AtomicWriteOptions = {}
): Promise<void> {
  const target = options.symlink === 'follow' ? await resolveTarget(path) : path
  const existing = await fileMode(target)
  const mode = options.mode ?? existing
  const temporary = join(dirname(target), `.${basename(target)}.${randomHex(8)}.tmp`)
  let handle
  try {
    handle = await open(temporary, 'wx', mode ?? 0o666)
  } catch (error) {
    const inPlace = existing !== undefined && !options.neverInPlace && options.existing !== 'refuse'
    if (!inPlace || !hasCode(error, 'EACCES', 'EPERM')) throw error
    await writeFile(target, data)
    return
  }
  try {
    try {
      await handle.writeFile(data)
      // The mode `open` takes is masked by the umask; the file keeps the one it had.
      if (mode !== undefined) await chmod(temporary, mode)
      await handle.sync()
    } finally {
      await handle.close()
    }
    await (options.existing === 'refuse' ? placeNewFile : replaceFile)(temporary, target)
  } catch (error) {
    await unlink(temporary).catch(() => undefined)
    throw error
  }
}
