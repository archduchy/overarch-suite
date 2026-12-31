import { access, constants, lstat, mkdir, stat } from 'node:fs/promises'
import { dirname } from 'node:path'

import { writeFileAtomic } from '@open-pencil/core/node/fs'

import type { MCPRoots } from '#mcp/root'
import { resolveSafePath } from '#mcp/tool/output'

/**
 * Carries when a served file last changed: in answers, the time read no later than the bytes;
 * in a save, the time the document last knew, so a newer file is not overwritten.
 */
export const FILE_MODIFIED_HEADER = 'x-openpencil-file-modified'

/** Carries where the served file is, URI-encoded: the one path that every way to write it leads to. */
export const FILE_PATH_HEADER = 'x-openpencil-file-path'

/** Why a save left the file alone, which the app asks the person about. */
export type SaveRefusal = 'changed' | 'missing' | 'read-only'

export class SaveRefusedError extends Error {
  constructor(
    readonly reason: SaveRefusal,
    path: string
  ) {
    const why: Record<SaveRefusal, string> = {
      changed: `${path} changed on disk since the document read it.`,
      missing: `${path} is no longer there.`,
      'read-only': `${path} is read-only.`
    }
    super(why[reason])
    this.name = 'SaveRefusedError'
  }
}

/** For a `catch`: null for a file that is not there; any other failure goes on. */
function absent(error: unknown): null {
  if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return null
  throw error
}

/**
 * Where the file at `path` inside `root` is, and when it last changed: null when there is no
 * such file.
 */
export async function findInsideRoot(
  path: string,
  root: MCPRoots
): Promise<{ realPath: string; modified: number | null }> {
  const { realPath } = await resolveSafePath(path, root)
  const stats = await stat(realPath).catch(absent)
  return { realPath, modified: stats?.isFile() ? stats.mtimeMs : null }
}

/** What a save checks before it writes. */
interface FileState {
  mtimeMs: number
  isFile(): boolean
}

async function assertSavable(
  target: string,
  stats: FileState | null,
  expected: number | undefined
) {
  if (!stats) {
    if (expected !== undefined) throw new SaveRefusedError('missing', target)
    return
  }
  if (!stats.isFile()) throw new Error(`${target} is not a regular file.`)
  if (expected !== undefined && stats.mtimeMs !== expected) {
    throw new SaveRefusedError('changed', target)
  }
  // Moving a file over a read-only one can succeed, so the file is asked first.
  await access(target, constants.W_OK).catch(() => {
    throw new SaveRefusedError('read-only', target)
  })
}

/**
 * Saves a document over the file at `path` inside `root`, creating its folders; a save that fails
 * leaves the file as it was. A link put at the resolved path meanwhile is replaced, not followed,
 * so nothing is written outside the root. With `expected`, the time the document last knew the
 * file at, a file that changed or went away since is refused rather than overwritten or brought
 * back.
 */
export async function saveInsideRoot(
  path: string,
  root: MCPRoots,
  bytes: Uint8Array,
  expected?: number
): Promise<{ written: string; byteLength: number; modified: number }> {
  const { realPath } = await resolveSafePath(path, root)
  const folder = dirname(realPath)
  const statsOf = () => lstat(realPath).catch(absent)
  await assertSavable(realPath, await statsOf(), expected)
  await mkdir(folder, { recursive: true })
  // The folder just made could have been a link put there meanwhile.
  const { realPath: realFolder } = await resolveSafePath(folder, root)
  if (realFolder !== folder) throw new Error(`The folder of ${realPath} changed while saving.`)

  // Again, since that took a moment in which another program may have saved.
  await assertSavable(realPath, await statsOf(), expected)
  await writeFileAtomic(realPath, bytes)
  const { mtimeMs } = await stat(realPath)
  return { written: realPath, byteLength: bytes.byteLength, modified: mtimeMs }
}
