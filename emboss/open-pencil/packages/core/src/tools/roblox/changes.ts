import * as v from 'valibot'

import { graphOf } from '#core/figma-api/graph'
import { defineTool, nodeNotFound } from '#core/tools/schema'

import { robloxSource } from './screen'

export const exportRobloxChanges = defineTool({
  name: 'export_roblox_changes',
  description:
    'Write the look that changed in a screen opened with import_roblox_screen back onto its own Roblox objects. as script (default) returns Luau to run in Studio, for example with its execute_luau tool: it finds each object by its place, changes only the listed properties in one undo step, and saves nothing. as model returns the .rbxmx or .rbxlx file given in source with only those properties replaced. Names, scripts, and everything else stay as they are. not_written names what cannot go back, such as new layers, new pictures, and looks Roblox has none like.',
  execution: { kind: 'async', mutation: 'none' },
  input: v.strictObject({
    id: v.pipe(v.string(), v.description('The outermost layer import_roblox_screen made')),
    as: v.optional(v.picklist(['script', 'model']), 'script'),
    source: v.optional(
      v.pipe(
        v.string(),
        v.description('For as model: the .rbxmx or .rbxlx file to put the look in, as text')
      )
    ),
    path: v.optional(
      v.pipe(
        v.string(),
        v.description('Write the script (.luau, .lua, .txt) or file here instead of returning it')
      )
    )
  }),
  execute: async (figma, args) => {
    const graph = graphOf(figma)
    const root = graph.getNode(args.id)
    if (!root) return nodeNotFound(args.id)
    const { changesScript, patchedModel, screenChanges } =
      await import('#core/io/formats/roblox/write-back')
    const changes = screenChanges(graph, root.id)
    const named = (notWritten: string[]) =>
      notWritten.length > 0 ? { not_written: notWritten } : {}
    if (args.as === 'script') {
      if (args.source !== undefined) return { error: 'source is only for as: "model"' }
      return {
        text: changesScript(changes),
        file_name: `${root.name}.luau`,
        objects: changes.changes.length,
        ...named(changes.notWritten)
      }
    }
    if (args.source === undefined)
      return { error: 'as: "model" needs the file to change in source_path or source' }
    const source = robloxSource(args.source)
    if (typeof source !== 'string')
      return {
        error:
          'Only .rbxmx and .rbxlx files can be changed. Save the model as .rbxmx in Studio, or use as: "script".'
      }
    const { text, objects, notWritten } = patchedModel(source, changes)
    return { text, file_name: `${root.name}.rbxmx`, objects, ...named(notWritten) }
  }
})
