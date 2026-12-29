import * as v from 'valibot'

import type { SharedStyleType } from '@open-pencil/scene-graph'
import {
  isLibraryStyle,
  localStyleNodes,
  sharedStyleNodes
} from '@open-pencil/scene-graph/shared-styles'

import { defineEditorTool } from './define'
import { named, needed } from './layers'
import { nameSchema } from './schema'

const TYPES = {
  color: 'FILL',
  text: 'TEXT',
  effect: 'EFFECT',
  grid: 'GRID'
} as const satisfies Record<string, SharedStyleType>

export const organizeStyles = defineEditorTool({
  name: 'organize_styles',
  description:
    'Keep shared styles in order: duplicate one, move it before or after another of its type, ' +
    'or rename a folder of them, the part of their names before "/".',
  input: v.strictObject({
    action: v.picklist(['duplicate', 'move', 'rename_folder']),
    style: v.optional(
      v.pipe(v.string(), v.description('Style ID or name, for duplicate and move'))
    ),
    name: v.optional(
      v.pipe(nameSchema, v.description('Name of the copy, or the folder’s new name'))
    ),
    before: v.optional(v.pipe(v.string(), v.description('For move: a style ID or name'))),
    after: v.optional(v.pipe(v.string(), v.description('For move: a style ID or name'))),
    type: v.optional(
      v.pipe(v.picklist(['color', 'text', 'effect', 'grid']), v.description('For rename_folder'))
    ),
    folder: v.optional(
      v.pipe(v.string(), v.description('For rename_folder: its full path, such as "Brand/Dark"'))
    )
  }),
  run(editor, args) {
    const { action } = args
    const { graph } = editor
    const known = (ref: string) => {
      // Layers name a style by an ID of its own, not by that of the layer that keeps its values.
      const styles = Object.values(TYPES)
        .flatMap((type) => sharedStyleNodes(graph, type))
        .map((style) => ({ id: style.source.id ?? '', name: style.name, style }))
      const { id, style } = named(styles, ref, 'styles')
      if (isLibraryStyle(style))
        throw new Error(`${style.name} comes from a library; change it in the library’s own file`)
      return { id, name: style.name, type: style.sharedStyleType }
    }
    const described = (ref: string) => {
      const { id, name } = known(ref)
      return { id, name }
    }
    if (action === 'rename_folder') {
      const type = TYPES[needed(args.type, 'type', action)]
      const folder = needed(args.folder, 'folder', action)
      const name = needed(args.name, 'name', action)
      const inside = localStyleNodes(graph, type).filter((style) =>
        style.name.startsWith(`${folder}/`)
      )
      if (inside.length === 0) throw new Error(`No ${args.type} styles in a folder "${folder}"`)
      editor.renameStyleFolder(type, folder, name)
      return { results: inside.map(({ source }) => described(source.id ?? '')) }
    }
    const style = known(needed(args.style, 'style', action))
    if (action === 'duplicate') {
      const id = editor.duplicateStyle(style.id, args.name ?? `${style.name} copy`)
      if (!id) throw new Error(`${style.name} could not be duplicated`)
      return described(id)
    }
    const side = args.before === undefined ? 'after' : 'before'
    const target = known(needed(args.before ?? args.after, 'before or after', action))
    if (target.type !== style.type) throw new Error('Styles are ordered among those of their type')
    editor.moveStyle(style.id, target.id, side)
    return described(style.id)
  }
})
