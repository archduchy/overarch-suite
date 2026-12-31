import { stat } from 'node:fs/promises'
import { extname } from 'node:path'

import { omit } from 'es-toolkit/object'
import { fromUint8Array } from 'js-base64'
import * as v from 'valibot'

import { ifThere } from '@open-pencil/core/node/fs'

import type { MCPRoots } from '#mcp/root'
import {
  FILE_PATH_RULE,
  readInsideRoot,
  resolveSafePath,
  withoutOutputPath,
  writesFileOutput
} from '#mcp/tool/output'

interface FileInput {
  /** The argument naming a file in the allowed folders. */
  path: string
  /** The Core argument the file fills: its bytes as Base64, or its text for a `text` input. */
  data: string
  description: string
  /** For a file read as text: the endings it can have, so a call reads no other kind of file. */
  text?: readonly string[]
  /** For a file read as bytes: the endings it can have, where not every file will do. */
  bytes?: readonly string[]
  /** Set where the tool also works without the file. */
  optional?: boolean
}

/**
 * A text file as people's programs leave it: UTF-8, or UTF-16 where its first bytes say so, as
 * PowerShell 5 writes it. Throws for anything else rather than passing on broken letters.
 */
export function decodeTextFile(bytes: Uint8Array, name: string): string {
  const [first, second] = bytes
  let encoding = 'utf-8'
  if (first === 0xff && second === 0xfe) encoding = 'utf-16le'
  else if (first === 0xfe && second === 0xff) encoding = 'utf-16be'
  try {
    return new TextDecoder(encoding, { fatal: true }).decode(bytes)
  } catch (cause) {
    throw new Error(`"${name}" is not text in UTF-8 or UTF-16; save it as UTF-8 first.`, { cause })
  }
}

/**
 * The tools that also take a file in the allowed folders in place of inline data. Clients can cut a
 * long argument short, so a photo sent as Base64 may arrive incomplete; a path keeps it out of
 * the call, and the server reads the file before the app runs the tool.
 */
const FILE_INPUTS: Partial<Record<string, FileInput>> = {
  set_image_fill: {
    path: 'image_path',
    data: 'image_data',
    description: `PNG, JPEG, or WEBP file to fill with, instead of image_data. ${FILE_PATH_RULE}`
  },
  render: {
    path: 'jsx_path',
    data: 'jsx',
    description: `A .jsx, .tsx, or .txt file holding the JSX, instead of jsx. ${FILE_PATH_RULE}`,
    text: ['.jsx', '.tsx', '.txt']
  },
  import_svg: {
    path: 'svg_path',
    data: 'svg',
    description: `An .svg file to import, instead of svg. ${FILE_PATH_RULE}`,
    text: ['.svg']
  },
  import_mermaid: {
    path: 'mermaid_path',
    data: 'mermaid',
    description: `A .mmd, .mermaid, .md, or .txt file holding the flowchart alone, instead of mermaid. ${FILE_PATH_RULE}`,
    text: ['.mmd', '.mermaid', '.md', '.txt']
  },
  fill_template: {
    path: 'csv_path',
    data: 'csv',
    description: `A .csv, .tsv, or .txt file holding the table, instead of csv or rows. ${FILE_PATH_RULE}`,
    text: ['.csv', '.tsv', '.txt'],
    optional: true
  },
  import_roblox_screen: {
    path: 'file_path',
    data: 'data',
    description: `A .rbxmx, .rbxm, .rbxlx, .rbxl, or .json file to open, instead of data. ${FILE_PATH_RULE}`,
    bytes: ['.rbxmx', '.rbxm', '.rbxlx', '.rbxl', '.json']
  },
  diff_pixels: {
    path: 'picture_path',
    data: 'picture',
    description: `A PNG, JPEG, or WEBP file to compare with, instead of picture or to. ${FILE_PATH_RULE}`,
    bytes: ['.png', '.jpg', '.jpeg', '.webp'],
    optional: true
  },
  export_roblox_changes: {
    path: 'source_path',
    data: 'source',
    description: `For as model: the .rbxmx or .rbxlx file the screen came from, instead of source. It is only read; path says where the new file goes. ${FILE_PATH_RULE}`,
    text: ['.rbxmx', '.rbxlx'],
    optional: true
  }
}

/** Whether a tool also takes a file to read in place of inline data. */
export function readsFileInput(toolName: string): boolean {
  return FILE_INPUTS[toolName] !== undefined
}

/** A tool's input with its file argument beside the data it replaces, both then optional. */
export function withFileInput(toolName: string, entries: v.ObjectEntries): v.ObjectEntries {
  const input = FILE_INPUTS[toolName]
  const data = input && entries[input.data]
  if (!input || !data) return entries
  return {
    ...entries,
    [input.data]: v.optional(data),
    [input.path]: v.optional(v.pipe(v.string(), v.minLength(1), v.description(input.description)))
  }
}

/** The arguments with a file argument replaced by what the file holds, read inside `root`. */
export async function readFileInput(
  toolName: string,
  args: Record<string, unknown>,
  root: MCPRoots,
  /** Asked before the file is read, with its canonical path. */
  consent?: (path: string) => Promise<void>
): Promise<Record<string, unknown>> {
  const input = FILE_INPUTS[toolName]
  if (!input) return args
  const { [input.path]: path, ...rest } = args
  const hasData = args[input.data] !== undefined
  if (typeof path !== 'string') {
    if (hasData || input.optional) return rest
    throw new Error(`Pass ${input.path} or ${input.data}`)
  }
  if (hasData) throw new Error(`Pass ${input.path} or ${input.data}, not both`)
  // The file read is the one asked about, even if a link inside the root changes meanwhile.
  const { realPath } = await resolveSafePath(path, root)
  const endings = input.text ?? input.bytes
  if (endings && !endings.includes(extname(realPath).toLowerCase())) {
    throw new Error(
      `"${realPath}" is not read: ${toolName} takes files ending in ${endings.join(' or ')}.`
    )
  }
  const stats = await ifThere(stat(realPath))
  if (!stats) throw new Error(`There is no file at "${realPath}".`)
  await consent?.(realPath)
  const bytes = await readInsideRoot(realPath, root, { dev: stats.dev, ino: stats.ino })
  return {
    ...rest,
    [input.data]: input.text ? decodeTextFile(bytes, realPath) : fromUint8Array(bytes)
  }
}

/** What the app gets of a call: files read in, and what only says where to write left out. */
export async function argsForApp(
  name: string,
  args: Record<string, unknown>,
  root: MCPRoots | null,
  consent?: (path: string) => Promise<void>
): Promise<Record<string, unknown>> {
  if (!root) return withoutOutputPath(name, args)
  return readFileInput(
    name,
    writesFileOutput(name) ? omit(args, ['overwrite']) : args,
    root,
    consent
  )
}
