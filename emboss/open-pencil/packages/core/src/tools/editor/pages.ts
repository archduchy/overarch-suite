import * as v from 'valibot'

import { setPageBackgrounds } from '#core/figma-api/page-backgrounds'

import { defineEditorTool } from './define'
import { colorOf } from './layers'
import { nameSchema } from './schema'

export const editPage = defineEditorTool({
  name: 'edit_page',
  description:
    'Rename a page, move it in the page list, give it a background color, or delete it with ' +
    'everything on it.',
  input: v.strictObject({
    page: v.optional(v.pipe(v.string(), v.description('Page ID; the page worked on if omitted'))),
    name: v.optional(nameSchema),
    index: v.optional(
      v.pipe(v.number(), v.integer(), v.minValue(0), v.description('Its place in the list, from 0'))
    ),
    background: v.optional(v.pipe(v.string(), v.description('Hex color, such as #F5F5F5'))),
    delete: v.optional(v.pipe(v.boolean(), v.description('true deletes the page')))
  }),
  run(editor, args, { pageId }) {
    const { graph } = editor
    const id = args.page ?? pageId
    const pages = graph.getPages()
    const page = pages.find((entry) => entry.id === id)
    if (!page) throw new Error(`No page ${id}; list_pages gives the page IDs`)
    if (args.delete) {
      if (pages.length === 1) throw new Error('A document keeps at least one page')
      editor.recordEdit({ label: 'Delete page', selection: 'keep' }, () => editor.deletePage(id))
      return { deleted: id, name: page.name }
    }
    const { name, index, background } = args
    if (name === undefined && index === undefined && background === undefined)
      throw new Error('Pass name, index, background, or delete')
    editor.recordEdit({ label: 'Edit page', selection: 'keep' }, () => {
      if (name !== undefined) editor.renamePage(id, name.trim())
      if (index !== undefined) editor.movePage(id, index)
      if (background === undefined) return
      const { a, ...solid } = colorOf(graph, background)
      const color = { ...solid, a: 1 }
      setPageBackgrounds(graph, graph.getNode(id) ?? page, [
        { type: 'SOLID', color, opacity: a, visible: true, blendMode: 'NORMAL' }
      ])
    })
    return {
      id,
      name: graph.getNode(id)?.name,
      index: graph.getPages().findIndex((entry) => entry.id === id)
    }
  }
})
