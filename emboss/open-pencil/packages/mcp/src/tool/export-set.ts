import { extname, join } from 'node:path'

import { compact } from 'es-toolkit/array'
import * as v from 'valibot'

import { MAX_EXPORT_EDGE } from '@open-pencil/core/tools'
import { errorMessage } from '@open-pencil/std/errors'
import { SECOND_MS } from '@open-pencil/std/timing'

import type { RPCJSONObject } from '#mcp/json'
import type { MCPRoots } from '#mcp/root'
import { assertWritable, FILE_PATH_RULE, writeToolOutput } from '#mcp/tool/output'
import { overwriteSchema } from '#mcp/tool/schema'

const MAX_ITEMS = 500
const MAX_SIZES = 8
const MAX_NAME_LENGTH = 120

/**
 * How long one call works before it answers with what is left. A client may stop waiting after
 * five minutes, and would then learn nothing of the files already written.
 */
export const EXPORT_SET_BUDGET_MS = 240 * SECOND_MS

/** What each format writes, and the app's tool that makes it. */
const FORMATS = {
  PNG: { ending: '.png', tool: 'export_image' },
  JPG: { ending: '.jpg', tool: 'export_image' },
  WEBP: { ending: '.webp', tool: 'export_image' },
  SVG: { ending: '.svg', tool: 'export_svg' }
} as const

export const exportSetEntries = {
  folder: v.pipe(
    v.string(),
    v.minLength(1),
    v.description(`Folder the files go into, made when missing. ${FILE_PATH_RULE}`)
  ),
  ids: v.optional(
    v.pipe(
      v.array(v.string()),
      v.minLength(1),
      v.maxLength(MAX_ITEMS),
      v.description('Layers to export, one file each (and size)')
    )
  ),
  children_of: v.optional(
    v.pipe(
      v.string(),
      v.description(
        'Instead of ids: export each layer directly inside this frame, group, section, or page. With neither, each top-level layer of the current page'
      )
    )
  ),
  format: v.optional(v.picklist(['PNG', 'JPG', 'WEBP', 'SVG']), 'PNG'),
  sizes: v.optional(
    v.pipe(
      v.array(v.pipe(v.number(), v.integer(), v.minValue(1), v.maxValue(MAX_EXPORT_EDGE))),
      v.minLength(1),
      v.maxLength(MAX_SIZES),
      v.description(
        'Longest edge of the picture in pixels, one file for each, such as [64, 128, 512]; without it, the layer’s own size. Not for SVG'
      )
    )
  ),
  name: v.optional(
    v.pipe(
      v.string(),
      v.regex(/\{(name|id|index)\}/, 'The pattern needs {name}, {id}, or {index}'),
      v.description(
        'File name without its ending: {name} is the layer’s name, {id} its ID, {index} its place from 1, {size} the size. Default "{name}", or "{name}-{size}" with several sizes'
      )
    )
  ),
  overwrite: overwriteSchema
}

const exportSetSchema = v.object(exportSetEntries)
export type ExportSetArgs = v.InferOutput<typeof exportSetSchema>

/** A layer to export, as the app names it. */
interface SetLayer {
  id: string
  name: string
}

const layerSchema = v.object({ id: v.string(), name: v.string() })
const treeSchema = v.object({
  tree: v.object({ ...layerSchema.entries, children: v.optional(v.array(layerSchema), []) })
})
const pageSchema = v.object({ children: v.array(layerSchema) })

/** What a set export needs of the server around it. */
export interface ExportSetHost {
  root: MCPRoots
  /** Runs one of the app's tools and answers with its result; rejects with why it failed. */
  callTool: (name: string, args: Record<string, unknown>) => Promise<RPCJSONObject | undefined>
  /** Asked before a file is written, for a server that asks. */
  consent?: (path: string) => Promise<void>
  signal?: AbortSignal
  /** The clock, in milliseconds, and how long the call may take. */
  now?: () => number
  budgetMs?: number
}

export interface ExportSetResult {
  folder: string
  written: number
  /** One line per layer whose every file was written. */
  done: string[]
  failed: { id: string; name?: string; file?: string; error: string }[]
  /** Layers the call had no time for. */
  not_done?: string[]
}

/** Names Windows keeps for devices, whatever their ending. */
const DEVICE_NAME = /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i
/** Characters no Windows file name can have; a slash in a layer's name makes no folder. */
// oxlint-disable-next-line no-control-regex -- control characters are among them
const UNUSABLE = /[<>:"/\\|?*\u0000-\u001F\u007F]+/g

/** `text` as a file name on every system, or `fallback` when nothing of it can be one. */
export function safeFileName(text: string, fallback: string): string {
  const usable = (value: string) =>
    [...value.normalize('NFC').replace(UNUSABLE, '-').replace(/\s+/g, ' ')]
      .slice(0, MAX_NAME_LENGTH)
      .join('')
      // A leading dot hides a file, and Windows drops dots and spaces at the end.
      .replace(/^[.\s]+|[.\s]+$/g, '')
  const name = usable(text) || usable(fallback) || 'layer'
  return DEVICE_NAME.test(name) ? `_${name}` : name
}

function filled(pattern: string, layer: SetLayer, index: number, size: number | null): string {
  const values: Record<string, string> = {
    name: layer.name,
    id: layer.id,
    index: String(index + 1),
    size: size === null ? '' : String(size)
  }
  return pattern.replace(/\{(name|id|index|size)\}/g, (_, key: string) => values[key] ?? '')
}

/** The set's file names, none twice, as two layers of one name would otherwise share a file. */
class FileNames {
  private readonly taken = new Set<string>()

  constructor(private readonly ending: string) {}

  next(wanted: string, fallback: string): string {
    const name = safeFileName(wanted, fallback)
    let file = name + this.ending
    // Windows and macOS take two names that differ only in case for one.
    for (let count = 2; this.taken.has(file.toLowerCase()); count++) {
      file = `${name}-${count}${this.ending}`
    }
    this.taken.add(file.toLowerCase())
    return file
  }
}

async function layersOf(args: ExportSetArgs, callTool: ExportSetHost['callTool']) {
  if (args.ids) return null
  if (args.children_of === undefined) {
    const page = v.parse(pageSchema, await callTool('get_page_tree', { depth: 1 }))
    return page.children
  }
  const answer = await callTool('get_page_tree', { root_id: args.children_of, depth: 2 })
  return v.parse(treeSchema, answer).tree.children
}

/** A named layer, found only as its turn comes, so a wrong ID costs that layer alone. */
async function namedLayer(id: string, callTool: ExportSetHost['callTool']): Promise<SetLayer> {
  const { tree } = v.parse(treeSchema, await callTool('get_page_tree', { root_id: id, depth: 1 }))
  return { id: tree.id, name: tree.name }
}

function fileLine(file: string, written: Record<string, unknown>): string {
  const { width, height, byteLength, notes, warnings } = written
  const size = typeof width === 'number' && typeof height === 'number' ? `${width}x${height}, ` : ''
  // What the picture or the SVG could not hold belongs beside the file that lacks it.
  const lacks = [notes, warnings].flatMap((list) =>
    Array.isArray(list)
      ? list.map((entry: unknown) =>
          typeof entry === 'string'
            ? entry
            : String(v.parse(v.object({ message: v.string() }), entry).message)
        )
      : []
  )
  const note = lacks.length > 0 ? `; ${lacks.join(' ')}` : ''
  return `${file} (${size}${String(byteLength)} bytes${note})`
}

function checkedArgs(args: ExportSetArgs): void {
  if (args.ids && args.children_of !== undefined) {
    throw new Error('Pass ids or children_of, not both')
  }
  if (args.format === 'SVG' && args.sizes) {
    throw new Error('An SVG has no size in pixels: leave sizes out')
  }
  if ((args.sizes?.length ?? 1) > 1 && args.name !== undefined && !args.name.includes('{size}')) {
    throw new Error('With several sizes the name pattern needs {size}, such as "{name}-{size}"')
  }
  if (args.name && extname(args.name).toLowerCase() === FORMATS[args.format].ending) {
    throw new Error(`Leave the ending out of name: ${FORMATS[args.format].ending} is added`)
  }
}

/**
 * Exports each layer to its own file, one after the other so the app holds one picture at a time.
 * A layer that fails leaves the rest alone, and each file is written as one export writes it:
 * inside the folders, never over another unasked, and whole or not at all.
 */
export async function exportSet(
  args: ExportSetArgs,
  {
    root,
    callTool,
    consent,
    signal,
    now = Date.now,
    budgetMs = EXPORT_SET_BUDGET_MS
  }: ExportSetHost
): Promise<ExportSetResult> {
  checkedArgs(args)
  const start = now()
  const { ending, tool } = FORMATS[args.format]
  const sizes: (number | null)[] = args.sizes ? [...new Set(args.sizes)] : [null]
  const pattern = args.name ?? (sizes.length > 1 ? '{name}-{size}' : '{name}')
  const listed = await layersOf(args, callTool)
  const targets: { id: string; layer?: SetLayer }[] =
    listed?.map((layer) => ({ id: layer.id, layer })) ??
    [...new Set(args.ids)].map((id) => ({ id }))
  if (targets.length > MAX_ITEMS) {
    throw new Error(
      `That is ${targets.length} layers; one call takes ${MAX_ITEMS}. Pass them as ids in parts`
    )
  }
  if (targets.length === 0) throw new Error('There are no layers to export there')

  const names = new FileNames(ending)
  const result: ExportSetResult = { folder: args.folder, written: 0, done: [], failed: [] }

  const write = async (layer: SetLayer, index: number, size: number | null): Promise<string> => {
    const file = names.next(filled(pattern, layer, index, size), layer.id)
    const path = join(args.folder, file)
    try {
      await assertWritable(path, root, args.overwrite === true)
      const made = await callTool(tool, {
        ids: [layer.id],
        ...(tool === 'export_image' && { format: args.format, maxEdge: MAX_EXPORT_EDGE }),
        ...(size !== null && { size })
      })
      const written =
        made &&
        (await writeToolOutput(tool, made, path, root, { consent, overwrite: args.overwrite }))
      if (!written) throw new Error('The app made no picture of it')
      result.written++
      return fileLine(file, written)
    } catch (error) {
      result.failed.push({ ...layer, file, error: errorMessage(error) })
      return ''
    }
  }

  for (const [index, target] of targets.entries()) {
    if (signal?.aborted || now() - start >= budgetMs) {
      result.not_done = targets.slice(index).map(({ id }) => id)
      break
    }
    try {
      const layer = target.layer ?? (await namedLayer(target.id, callTool))
      const files: string[] = []
      for (const size of sizes) files.push(await write(layer, index, size))
      const lines = compact(files)
      if (lines.length > 0) result.done.push(`${layer.id} ${layer.name}: ${lines.join(', ')}`)
    } catch (error) {
      result.failed.push({ id: target.id, error: errorMessage(error) })
    }
  }
  return result
}
