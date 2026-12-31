import { constants } from 'node:fs'
import { access, lstat, mkdir, open, readlink, realpath, type FileHandle } from 'node:fs/promises'
import { dirname, basename, extname, join, parse, resolve, sep as osSep } from 'node:path'

import { compact } from 'es-toolkit/array'
import { omit } from 'es-toolkit/object'
import { toUint8Array } from 'js-base64'
import type * as v from 'valibot'

import { MAX_REMOTE_FILE_BYTES } from '@open-pencil/core/io/remote'
import { hasCode, ifThere, writeFileAtomic } from '@open-pencil/core/node/fs'
import { imageSize } from '@open-pencil/scene-graph/images'

import { assertReachable, type FileFolders } from '#mcp/folders'
import type { MCPRoots } from '#mcp/root'
import { overwriteSchema } from '#mcp/tool/schema'

/** Returns true for filesystem errors that indicate a missing or unresolvable path (ENOENT, ENOTDIR, ELOOP). */
function isMissingPathError(e: unknown): boolean {
  const code =
    typeof e === 'object' && e !== null && 'code' in e ? (e as { code?: unknown }).code : undefined
  return code === 'ENOENT' || code === 'ENOTDIR' || code === 'ELOOP'
}

/**
 * Resolve a file path and verify it stays within the allowed root directory.
 * Uses fs.realpath to resolve symlinks for the security check, preventing
 * traversal attacks where a symlink inside root points outside root.
 * Returns the resolved (normalized) path for display and file operations.
 */

/** Walk up from `p` until we find a path that realpath() can resolve. */
async function resolveRealAncestor(
  p: string
): Promise<{ realAncestor: string; remainder: string }> {
  let current = resolve(p)
  let remainder = ''
  let iterations = 0
  do {
    try {
      const real = await realpath(current)
      return { realAncestor: real, remainder }
    } catch (e) {
      if (!isMissingPathError(e)) throw e
      const parent = dirname(current)
      if (parent === current) return { realAncestor: current, remainder }
      remainder = osSep + basename(current) + remainder
      current = parent
    }
    iterations++
  } while (iterations < 64) // depth limit to prevent infinite loops
  // Fail closed: if we exceeded the depth limit, the path may contain
  // unresolved symlink components (e.g., circular symlinks). Returning a
  // partially-resolved path would allow it to pass containment checks
  // even though the fully-resolved path could be outside root.
  throw new Error(`Path resolution depth limit exceeded (possible circular symlinks): ${p}`)
}

/**
 * Walks the non-existent path segments (remainder) from the real ancestor and
 * rejects any that are symlinks. A symlink in a non-existent path segment
 * could point outside the allowed root — when the file is eventually written,
 * the OS follows the symlink chain and the write lands outside root.
 */
async function assertNoSymlinksInRemainder(realAncestor: string, remainder: string): Promise<void> {
  if (!remainder) return
  const segments = compact(remainder.split(osSep))
  let current = realAncestor
  for (const seg of segments) {
    current = join(current, seg)
    try {
      const stat = await lstat(current)
      if (stat.isSymbolicLink()) {
        throw new Error(`Path is outside the allowed root: symlink at ${current}`)
      }
    } catch (e) {
      if (e instanceof Error && e.message.includes('outside the allowed root')) throw e
      if (!isMissingPathError(e)) throw e
      // lstat failed — the component doesn't exist at all, which is expected
      // since we're creating a new file. No symlink to worry about.
    }
  }
}

/** Throw if `rootPath` is trivially broad (e.g. "/" or "C:\"). */
function assertNarrowRoot(rootPath: string, original: string): void {
  const normalized = resolve(rootPath)
  const parsedRoot = parse(normalized).root
  if (normalized === '/' || normalized === osSep || normalized === parsedRoot) {
    throw new Error(
      `Root path is too broad: "${original}" (resolved to "${normalized}"). ` +
        'Specify a narrower OPENPENCIL_MCP_ROOT directory.'
    )
  }
}

/** Resolve `p` to its realpath-validated canonical form, handling non-existent paths. */
async function resolveRealPath(p: string): Promise<string> {
  try {
    return await realpath(p)
  } catch (e) {
    if (!isMissingPathError(e)) throw e
    const parentDir = dirname(p)
    const baseName = basename(p)
    try {
      const realParent = await realpath(parentDir)
      return join(realParent, baseName)
    } catch (e) {
      if (!isMissingPathError(e)) throw e
      const { realAncestor, remainder } = await resolveRealAncestor(parentDir)
      await assertNoSymlinksInRemainder(realAncestor, remainder)
      return join(realAncestor, remainder.slice(osSep.length), baseName)
    }
  }
}

export interface SafePathResult {
  /** The user-provided normalized path (for display/error messages). */
  resolved: string
  /** The canonical realpath-validated path (for filesystem operations). */
  realPath: string
}

const MAX_SYMLINK_DEPTH = 16

/** Resolve even a dangling leaf before checking containment; missing parent components must not be links. */
async function canonicalTarget(resolved: string, depth = 0): Promise<string> {
  if (depth >= MAX_SYMLINK_DEPTH)
    throw new Error(
      `Symlink resolution depth limit exceeded (possible circular symlinks): ${resolved}`
    )
  try {
    return await realpath(resolved)
  } catch (error) {
    if (!isMissingPathError(error)) throw error
  }
  try {
    if ((await lstat(resolved)).isSymbolicLink()) {
      const target = await readlink(resolved)
      return await canonicalTarget(resolve(dirname(resolved), target), depth + 1)
    }
  } catch (error) {
    if (!isMissingPathError(error)) throw error
  }
  return resolveRealPath(resolved)
}

/**
 * On Windows a path like `\\\\host\\share\\file` reaches that computer, and may sign in to it, as soon
 * as anything looks at it, so it is refused by its text alone, as are device paths (`\\\\.\\`,
 * `\\\\?\\`). Only a share a root lies on is known already.
 */
function assertKnownPlace(path: string, directories: readonly string[]): void {
  if (!path.startsWith('\\\\')) return
  const place = parse(path).root.toLowerCase()
  if (directories.some((directory) => parse(directory).root.toLowerCase() === place)) return
  throw new Error('Path is outside the allowed roots: network and device paths are not opened')
}

/** The legacy single directory may not exist yet. */
async function canonicalLegacyRoot(root: string): Promise<string> {
  assertNarrowRoot(root, root)
  const { realAncestor, remainder } = await resolveRealAncestor(root)
  await assertNoSymlinksInRemainder(realAncestor, remainder)
  const directory = join(realAncestor, remainder.slice(osSep.length))
  assertNarrowRoot(directory, root)
  return directory
}

/** The folders of `root` as canonical paths. */
async function reachableFolders(root: MCPRoots): Promise<FileFolders> {
  if (typeof root === 'string') return { folders: [await canonicalLegacyRoot(root)] }
  return 'folders' in root ? root : { folders: root }
}

export async function resolveSafePath(filePath: string, root: MCPRoots): Promise<SafePathResult> {
  const several = typeof root === 'string' ? [root] : root
  const given = 'folders' in several ? several.folders : several
  const [first] = given
  if (!first) throw new Error('No MCP roots configured')
  const resolved = resolve(first, filePath)
  const reachable = await reachableFolders(root)
  assertKnownPlace(resolved, [first, ...reachable.folders])
  const realPath = await canonicalTarget(resolved)
  assertReachable(realPath, reachable, resolved)
  return { realPath, resolved }
}

/** What every path argument of a file tool says about where it can be. */
export const FILE_PATH_RULE =
  "Whole paths work in the allowed folders, such as this session's project; a refusal names them. " +
  'A relative path starts at the first, the designs folder.'

/** What a tool's result writes to a file. */
interface FileOutput {
  content: (result: Record<string, unknown>) => string | Uint8Array | null
  /** The endings its file can have, so that a drawing never lands in a script or a settings file. */
  endings: (result: Record<string, unknown>) => readonly string[]
}

const IMAGE_ENDINGS: Partial<Record<string, readonly string[]>> = {
  'image/png': ['.png'],
  'image/jpeg': ['.jpg', '.jpeg'],
  'image/webp': ['.webp']
}

const base64Of = (result: Record<string, unknown>) =>
  typeof result.base64 === 'string' ? toUint8Array(result.base64) : null

const textOf = ({ text }: Record<string, unknown>) => (typeof text === 'string' ? text : null)

const SCRIPT_ENDINGS = ['.luau', '.lua', '.txt']

/**
 * The tools whose `path` names a file to write their result to, and what each writes. Other
 * tools' `path` is their own data, such as `create_vector`'s SVG path, and never touches disk.
 */
const FILE_OUTPUTS: Partial<Record<string, FileOutput>> = {
  export_svg: {
    content: ({ svg }) => (typeof svg === 'string' ? svg : null),
    endings: () => ['.svg']
  },
  get_jsx: {
    content: ({ jsx }) => (typeof jsx === 'string' ? jsx : null),
    endings: () => ['.jsx', '.tsx', '.txt']
  },
  export_image: {
    content: base64Of,
    endings: ({ mimeType }) => IMAGE_ENDINGS[String(mimeType)] ?? []
  },
  export_pdf: { content: base64Of, endings: () => ['.pdf'] },
  export_roblox_changes: {
    content: textOf,
    endings: ({ file_name: name }) =>
      String(name).endsWith('.rbxmx') ? ['.rbxmx', '.rbxlx'] : SCRIPT_ENDINGS
  },
  export_roblox_script: { content: textOf, endings: () => SCRIPT_ENDINGS },
  preview_roblox_screen: { content: base64Of, endings: () => ['.png'] },
  diff_pixels: { content: base64Of, endings: () => ['.png'] },
  export_file: {
    content: (result) => textOf(result) ?? base64Of(result),
    endings: ({ file_name: name }) =>
      typeof name === 'string' && extname(name) ? [extname(name).toLowerCase()] : []
  }
}
/** What a result holds of the file itself, left out once that is written. */
const CONTENT_FIELDS = ['svg', 'jsx', 'base64', 'text', 'byteLength', 'file_name']

const FILE_OUTPUT_HINTS: Partial<Record<string, string>> = {
  get_jsx: 'Or pass path to write the complete JSX to a file.'
}

export function withoutOutputPath(
  toolName: string,
  args: Record<string, unknown>
): Record<string, unknown> {
  return writesFileOutput(toolName) ? omit(args, ['path', 'overwrite']) : args
}

export function withFileOutputHint<T extends Record<string, unknown>>(
  toolName: string,
  result: T | undefined,
  canWriteFiles: boolean
): T | undefined {
  const hint = FILE_OUTPUT_HINTS[toolName]
  if (!canWriteFiles || !hint || result?.truncated !== true) {
    return result
  }
  return { ...result, note: compact([result.note, hint]).join(' ') }
}

/** Whether a tool's `path` argument names a file it writes, rather than data of its own. */
export function writesFileOutput(toolName: string): boolean {
  return toolName in FILE_OUTPUTS
}

/** The input of a tool that writes a file, with the switch that lets it replace one. */
export function withOverwrite(toolName: string, entries: v.ObjectEntries): v.ObjectEntries {
  return writesFileOutput(toolName) ? { ...entries, overwrite: overwriteSchema } : entries
}

/** Says that a file is in the way, and what to do about it. */
function existsError(path: string, stats: { size: number; mtime: Date } | null): Error {
  const about = stats
    ? ` (${stats.size} bytes, changed ${stats.mtime.toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short' })})`
    : ''
  return new Error(
    `"${path}" is already there${about}, so nothing was written. ` +
      'Pass overwrite: true to replace it, or another path.'
  )
}

/** Fails when a file could not be written to a path, before the work of making its content. */
export async function assertWritable(
  filePath: string,
  root: MCPRoots,
  overwrite: boolean
): Promise<void> {
  const { realPath } = await resolveSafePath(filePath, root)
  const stats = overwrite ? null : await ifThere(lstat(realPath))
  if (stats) throw existsError(realPath, stats)
}

export interface WriteOptions {
  /**
   * Marks a canonical path the person was asked about: the write then fails if its folder
   * resolves anywhere else, such as a folder swapped for a link while they were asked.
   */
  approved?: boolean
  /** Replaces a file that is there; without it, that file stays and the write fails. */
  overwrite?: boolean
}

/**
 * Write `content` to a path inside `root`, creating its folders, and return where it landed. The
 * file is written beside its place and moved there whole, so whatever fails on the way, an older
 * file stays as it was.
 */
export async function writeInsideRoot(
  filePath: string,
  root: MCPRoots,
  content: string | Uint8Array,
  { approved = false, overwrite = false }: WriteOptions = {}
): Promise<{ written: string; byteLength: number }> {
  const { resolved } = await resolveSafePath(filePath, root)
  // The folder is used by its canonical path, so a folder swapped for a link above the file
  // cannot move the write out of the root; it is checked again once made.
  const { realPath: parentDir } = await resolveSafePath(dirname(resolved), root)
  const moved = async (folder: string) => {
    if (approved && folder !== dirname(resolved)) {
      throw new Error(`The folder of ${resolved} changed after it was approved.`)
    }
  }
  await moved(parentDir)
  await mkdir(parentDir, { recursive: true })
  await moved((await resolveSafePath(parentDir, root)).realPath)
  const target = join(parentDir, basename(resolved))
  const there = await ifThere(lstat(target))
  if (there && !overwrite) throw existsError(target, there)
  // A link in the file's place, such as one put there while the person was asked, is not written
  // through, nor replaced: it is not the file that was named.
  if (there && !there.isFile()) throw new Error(`${target} is not a regular file.`)
  if (there) {
    // Moving a file over a read-only one can succeed, so the file is asked first.
    await access(target, constants.W_OK).catch((error) => {
      if (!hasCode(error, 'EACCES', 'EPERM')) throw error
      throw new Error(`${target} is read-only, so nothing was written.`)
    })
  }
  try {
    await writeFileAtomic(target, content, {
      existing: overwrite ? 'replace' : 'refuse',
      neverInPlace: true
    })
  } catch (error) {
    // One that came while this was written.
    throw hasCode(error, 'EEXIST') ? existsError(target, await ifThere(lstat(target))) : error
  }
  const byteLength =
    typeof content === 'string' ? Buffer.byteLength(content, 'utf8') : content.byteLength
  return { written: target, byteLength }
}

const READ_CHUNK_BYTES = 1024 * 1024

/**
 * Read an open file to its end in chunks, refusing it as soon as it passes the cap, so a file
 * that grows while it is read is never buffered whole.
 */
async function readBounded(handle: FileHandle, name: string): Promise<Uint8Array<ArrayBuffer>> {
  const chunks: Uint8Array[] = []
  let total = 0
  for (;;) {
    const chunk = new Uint8Array(READ_CHUNK_BYTES)
    const { bytesRead } = await handle.read(chunk, 0, chunk.length, total)
    if (bytesRead === 0) break
    total += bytesRead
    if (total > MAX_REMOTE_FILE_BYTES) {
      throw new Error(`"${name}" is larger than ${MAX_REMOTE_FILE_BYTES} bytes`)
    }
    chunks.push(chunk.subarray(0, bytesRead))
  }
  const bytes = new Uint8Array(total)
  let offset = 0
  for (const chunk of chunks) {
    bytes.set(chunk, offset)
    offset += chunk.length
  }
  return bytes
}

/** Read a file inside `root`, refusing one larger than `MAX_REMOTE_FILE_BYTES`. */
/** Which file a path named when it was checked: its device and inode. */
export interface FileIdentity {
  dev: number
  ino: number
}

export async function readInsideRoot(
  filePath: string,
  root: MCPRoots,
  /** The file approved earlier; a different one at the path now is refused. */
  expected?: FileIdentity
): Promise<Uint8Array<ArrayBuffer>> {
  const { realPath } = await resolveSafePath(filePath, root)
  // One descriptor for the checks and the read, so the file cannot be swapped between them; a
  // symlink in its place is refused, and a folder swapped above it is caught by the re-check.
  // Windows has no O_NOFOLLOW (it is undefined there), so only the re-check guards it.
  const handle = await open(realPath, constants.O_RDONLY | constants.O_NOFOLLOW)
  try {
    const stats = await handle.stat()
    if (!stats.isFile()) throw new Error(`"${basename(realPath)}" is not a file`)
    if (expected && (stats.dev !== expected.dev || stats.ino !== expected.ino)) {
      throw new Error(`"${basename(realPath)}" changed while it was asked about`)
    }
    if (stats.size > MAX_REMOTE_FILE_BYTES) {
      throw new Error(`"${basename(realPath)}" is larger than ${MAX_REMOTE_FILE_BYTES} bytes`)
    }
    await resolveSafePath(realPath, root)
    return await readBounded(handle, basename(realPath))
  } finally {
    await handle.close()
  }
}

export interface ToolOutputOptions {
  /** Asked before the file is written, with its canonical path. */
  consent?: (path: string) => Promise<void>
  overwrite?: boolean
}

/**
 * Writes what a tool made to the file its caller named, and answers with where it is, its size,
 * and all the result says beside the content, such as what the format could not hold. Null when
 * the result holds no content, as when the tool failed.
 */
export async function writeToolOutput(
  toolName: string,
  result: Record<string, unknown>,
  filePath: string,
  root: MCPRoots,
  { consent, overwrite = false }: ToolOutputOptions = {}
): Promise<Record<string, unknown> | null> {
  const output = FILE_OUTPUTS[toolName]
  const content = output?.content(result)
  if (!output || content == null) return null
  // The file written is the one asked about, even if a link inside the root changes meanwhile.
  const { realPath } = await resolveSafePath(filePath, root)
  const endings = output.endings(result)
  if (endings.length > 0 && !endings.includes(extname(realPath).toLowerCase())) {
    throw new Error(
      `"${realPath}" does not end in ${endings.join(' or ')}, which is what ${toolName} makes here. ` +
        'Nothing was written.'
    )
  }
  await assertWritable(realPath, root, overwrite)
  await consent?.(realPath)
  const file = await writeInsideRoot(realPath, root, content, {
    approved: consent !== undefined,
    overwrite
  })
  const size = typeof content === 'string' ? null : imageSize(content)
  return { ...file, ...omit(result, CONTENT_FIELDS), ...size }
}
