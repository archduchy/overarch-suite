import { dirname, isAbsolute, resolve } from 'node:path'

import type { Context, Hono } from 'hono'
import { bodyLimit } from 'hono/body-limit'

import { MAX_REMOTE_FILE_BYTES } from '@open-pencil/core/io/remote'
import { errorMessage } from '@open-pencil/std/errors'

import type { MCPRoots } from '#mcp/root'
import {
  FILE_MODIFIED_HEADER,
  FILE_PATH_HEADER,
  findInsideRoot,
  saveInsideRoot,
  SaveRefusedError
} from '#mcp/server/served-document'
import { readInsideRoot, resolveSafePath } from '#mcp/tool/output'

/**
 * The path after `/files/`, one encoded segment per folder, so the URL ends in the file's name.
 * Empty segments keep a POSIX root (`/files//Users/…`) and a Windows share (`/files///server/…`).
 * Decoded from the raw URL, since the router's path is already partly decoded.
 */
function filePath(c: Context): string {
  const pathname = new URL(c.req.url).pathname
  return pathname.slice('/files/'.length).split('/').map(decodeURIComponent).join('/')
}

function failure(c: Context, e: unknown) {
  if (e instanceof SaveRefusedError) return c.json({ error: e.message, reason: e.reason }, 409)
  return c.json({ error: errorMessage(e) }, 400)
}

/** The file's time a save expects, or undefined for one that replaces whatever is there. */
function expectedModified(c: Context): number | undefined {
  const header = c.req.header(FILE_MODIFIED_HEADER)
  if (header === undefined) return undefined
  const time = Number(header)
  if (!header || !Number.isFinite(time)) throw new Error(`Invalid ${FILE_MODIFIED_HEADER} header`)
  return time
}

/** Where `/files` reads and writes: inside `root`, and the files the person `given` it one by one. */
export interface FileAccess {
  root: MCPRoots | null
  given?: (path: string) => boolean
}

/** The roots to reach `path` in: its own folder for a given file, which must be no link by now. */
async function rootsFor(path: string, { root, given }: FileAccess): Promise<MCPRoots> {
  // The page names it with slashes, whatever the system's own separator.
  const file = resolve(path)
  if (isAbsolute(path) && given?.(file)) {
    await resolveSafePath(file, [file])
    return [file, dirname(file)]
  }
  if (root === null) throw new Error('Path is outside the allowed roots')
  return root
}

/**
 * A browser app cannot reach the paths the file tools name, so it reads and writes them through
 * `/files/`: inside the same root the tools resolve them in, and the files the person gave it. The
 * caller guards the route with the server's token. HEAD answers only when a file last changed, for
 * an app that watches one it has open; a PUT naming the time it expects is refused with 409 when
 * the file is not as expected.
 */
export function registerFileRoutes(app: Hono, access: FileAccess): void {
  app.get('/files/*', async (c) => {
    try {
      const path = filePath(c)
      const root = await rootsFor(path, access)
      // Read before the bytes: a write in between leaves an older time, which a save checks.
      const { realPath, modified } = await findInsideRoot(path, root)
      const place = { [FILE_PATH_HEADER]: encodeURIComponent(realPath) }
      if (c.req.method === 'HEAD' && modified === null) return c.body(null, 404, place)
      const headers = {
        ...place,
        'content-type': 'application/octet-stream',
        ...(modified === null ? {} : { [FILE_MODIFIED_HEADER]: String(modified) })
      }
      if (c.req.method === 'HEAD') return c.body(null, 200, headers)
      if (modified === null) throw new Error(`There is no file at "${path}"`)
      return c.body(await readInsideRoot(path, root), 200, headers)
    } catch (e) {
      return failure(c, e)
    }
  })
  app.put(
    '/files/*',
    bodyLimit({
      maxSize: MAX_REMOTE_FILE_BYTES,
      onError: (c) => c.json({ error: 'File is too large' }, 413)
    }),
    async (c) => {
      try {
        const expected = expectedModified(c)
        const path = filePath(c)
        const root = await rootsFor(path, access)
        const bytes = new Uint8Array(await c.req.arrayBuffer())
        return c.json(await saveInsideRoot(path, root, bytes, expected))
      } catch (e) {
        return failure(c, e)
      }
    }
  )
}
