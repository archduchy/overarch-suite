import { stat } from '@tauri-apps/plugin-fs'

import { SaveConflictError } from '@/app/document/io/save/conflict'
import { isDiskPath, readServedModified } from '@/app/document/io/served'
import { isTauri } from '@/app/tauri/env'

/**
 * When the file was last changed, in milliseconds; null when it is gone or cannot be read, as a
 * browser handle without permission. A document from the web has a URL, with no time to read.
 */
export async function readFileModified(
  { path, handle }: { path?: string | null; handle?: FileSystemFileHandle | null },
  signal?: AbortSignal
): Promise<number | null> {
  try {
    if (path && isTauri()) return (await stat(path)).mtime?.getTime() ?? null
    if (isDiskPath(path)) return await readServedModified(path, signal)
    if (handle) return (await handle.getFile()).lastModified
  } catch {
    return null
  }
  return null
}

/**
 * Stops a save the person asked for when its file changed since the document knew it at `known`,
 * so they are asked before it is replaced. A time that cannot be read stops nothing.
 */
export async function refuseReplacingChanges(
  file: { path?: string | null; handle?: FileSystemFileHandle | null },
  known: number | null
): Promise<void> {
  if (known === null) return
  const now = await readFileModified(file)
  if (now === null || now === known) return
  throw new SaveConflictError('changed', file.path ?? file.handle?.name ?? '')
}

/** An automatic save could not confirm its file is as the document read or wrote it, and left it. */
export class FileChangedOnDiskError extends Error {
  constructor() {
    super(
      "The file changed since this document read it, or its time can't be read; automatic saving is paused."
    )
    this.name = 'FileChangedOnDiskError'
  }
}
