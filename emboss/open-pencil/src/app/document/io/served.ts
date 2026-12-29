import { until } from '@vueuse/core'
import { hasProtocol } from 'ufo'
import * as v from 'valibot'
import { shallowRef } from 'vue'

import { SECOND_MS } from '@open-pencil/std/timing'

import { SaveConflictError } from '@/app/document/io/save/conflict'
import { saveConflictReasonSchema } from '@/app/document/io/save/schema'
import { isTauri } from '@/app/tauri/env'

/**
 * Where a browser app reads and writes files by their path on this computer: the MCP server's
 * `/files/`, which reaches only the folders it was given.
 */
export interface ServedFiles {
  url: (path: string) => URL
  headers: Record<string, string>
}

/** `FILE_MODIFIED_HEADER` in `packages/mcp/src/server/served-document.ts`. */
const MODIFIED_HEADER = 'x-openpencil-file-modified'

/** `FILE_PATH_HEADER` there. */
const PATH_HEADER = 'x-openpencil-file-path'

/** A page reaches the server a moment after it loads, so what needs it at once waits this long. */
const SERVER_WAIT_MS = 3 * SECOND_MS

const server = shallowRef<ServedFiles | null>(null)

/**
 * Names the server documents opened by a path read and save through, until the returned function
 * ends it. Ending one another server has replaced since leaves the newer one.
 */
export function serveFilesFrom(files: ServedFiles): () => void {
  server.value = files
  return () => {
    if (server.value === files) server.value = null
  }
}

export function servesFiles(): boolean {
  return server.value !== null
}

/**
 * Whether `path` is a file on this computer, which a save writes in place: any path on desktop,
 * and in a browser one the server was asked for. A document fetched from the web keeps its
 * address as its path, which nothing can write to.
 */
export function isDiskPath(path: string | null | undefined): path is string {
  return !!path && (isTauri() || !hasProtocol(path))
}

/** The server that serves files, once the page has reached it; null when `timeout` passes first. */
export async function whenFilesServed(timeout = SERVER_WAIT_MS): Promise<ServedFiles | null> {
  return server.value ?? (await until(server).not.toBeNull({ timeout }))
}

async function request(path: string, init: RequestInit = {}): Promise<Response> {
  const files = await whenFilesServed()
  init.signal?.throwIfAborted()
  if (!files) throw new Error(`"${path}" cannot be reached: the MCP server is not connected.`)
  const headers = { ...files.headers, ...Object.fromEntries(new Headers(init.headers)) }
  return fetch(files.url(path), { ...init, headers }).catch((error: unknown) => {
    if (init.signal?.aborted) throw error
    throw new Error(`"${path}" cannot be reached: the MCP server does not answer.`, {
      cause: error
    })
  })
}

/** When a file the server answered with was last changed, a time never newer than its bytes. */
export function servedModified(response: Response): number | null {
  const header = response.headers.get(MODIFIED_HEADER)
  const time = header ? Number(header) : Number.NaN
  return Number.isFinite(time) ? time : null
}

/** The whole path of the file the server answered for, or null when it does not say. */
export function servedPath(response: Response): string | null {
  const header = response.headers.get(PATH_HEADER)
  return header ? decodeURIComponent(header) : null
}

/**
 * `path` as the disk has it, from its root and with its folders' own names, so one file always
 * goes by one path. As given on desktop, or when the server cannot tell.
 */
export async function fullDiskPath(path: string): Promise<string> {
  if (isTauri()) return path
  return servedPath(await request(path, { method: 'HEAD' })) ?? path
}

/** When the file at `path` last changed; null when it is gone or the server cannot be reached. */
export async function readServedModified(
  path: string,
  signal?: AbortSignal
): Promise<number | null> {
  const response = await request(path, { method: 'HEAD', signal })
  return response.ok ? servedModified(response) : null
}

/** Whether the server says there is no file at `path`; throws when it cannot be asked. */
export async function isServedFileGone(path: string): Promise<boolean> {
  return (await request(path, { method: 'HEAD' })).status === 404
}

const refusalSchema = v.pipe(
  v.string(),
  v.parseJson(),
  v.object({ error: v.string(), reason: v.optional(saveConflictReasonSchema) })
)
const savedSchema = v.pipe(
  v.string(),
  v.parseJson(),
  v.object({ modified: v.optional(v.number()) })
)

async function refusal(response: Response) {
  const text = await response.text()
  const parsed = v.safeParse(refusalSchema, text)
  return parsed.success ? parsed.output : { error: text, reason: undefined }
}

export async function readServedFile(path: string, signal?: AbortSignal): Promise<ArrayBuffer> {
  const response = await request(path, { signal })
  if (!response.ok) throw new Error(`Could not read ${path}: ${(await refusal(response)).error}`)
  return response.arrayBuffer()
}

/**
 * Writes the file at `path` and resolves with its new time. `expected` is the time the document
 * last knew it at: a file that is not as it was then, or cannot be written, is left alone and
 * rejects with `SaveConflictError`. Without `expected`, whatever is there is replaced.
 */
export async function writeServedFile(
  path: string,
  data: Blob,
  expected?: number
): Promise<number | null> {
  const response = await request(path, {
    method: 'PUT',
    headers: {
      'content-type': 'application/octet-stream',
      ...(expected === undefined ? {} : { [MODIFIED_HEADER]: String(expected) })
    },
    body: data
  })
  if (response.ok) {
    const saved = v.safeParse(savedSchema, await response.text())
    return saved.success ? (saved.output.modified ?? null) : null
  }
  const { error, reason } = await refusal(response)
  if (reason) throw new SaveConflictError(reason, path)
  throw new Error(`Could not write ${path}: ${error}`)
}
