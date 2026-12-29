import { uniq } from 'es-toolkit/array'
import { omitBy } from 'es-toolkit/object'
import { isUndefined } from 'es-toolkit/predicate'
import * as v from 'valibot'

import { findOnPage, textSearchPattern } from '#core/editor/find'

import { defineEditorTool } from './define'
import { layersOf } from './layers'

const MOST_LISTED = 100

export const findReplaceText = defineEditorTool({
  name: 'find_replace_text',
  description:
    'Find words in the visible text layers of a page, or everywhere, and replace them if ' +
    '`replace` is given; each replacement keeps the styling of the words it replaces.',
  input: v.strictObject({
    find: v.pipe(v.string(), v.nonEmpty(), v.description('Plain text, not a pattern')),
    replace: v.optional(v.pipe(v.string(), v.description('Omit to only find; "" deletes'))),
    match_case: v.optional(v.boolean(), false),
    whole_word: v.optional(v.boolean(), false),
    all_pages: v.optional(v.boolean(), false),
    within: v.optional(v.pipe(v.array(v.string()), v.description('Only inside these layers')))
  }),
  prepare: async (editor, args) => {
    // Pages a big file has not read yet; the call's own page was read before.
    if (!args.all_pages) return
    for (const { id } of editor.graph.getPages()) await editor.preparePageNodes(id)
  },
  run(editor, args, { pageId }) {
    const { graph } = editor
    const pattern = textSearchPattern(args.find, {
      matchCase: args.match_case,
      wholeWord: args.whole_word
    })
    if (!pattern) throw new Error('find must not be empty')
    const inside = args.within && new Set(layersOf(editor, args.within).map(({ id }) => id))
    const pages = args.all_pages ? graph.getPages().map(({ id }) => id) : [pageId]
    const matches = pages
      .flatMap((id) => findOnPage(graph, id, pattern, { names: false }))
      .filter(({ nodeId }) => !inside || graph.closest(nodeId, ({ id }) => inside.has(id)))
    const layers = uniq(matches.map(({ nodeId }) => nodeId))
    const replaced =
      args.replace === undefined
        ? undefined
        : editor.replaceTextMatches(matches, args.replace, { keepCase: !args.match_case })
    const answer = {
      found: matches.length,
      replaced,
      results: layers.slice(0, MOST_LISTED).map((id) => ({ id, text: graph.getNode(id)?.text })),
      layers_not_listed: layers.length > MOST_LISTED ? layers.length - MOST_LISTED : undefined
    }
    return omitBy(answer, isUndefined)
  }
})
