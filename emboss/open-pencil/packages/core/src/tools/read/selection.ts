import * as v from 'valibot'

import { toolNumber, defineTool, nodeNotFound, nodeToResult } from '#core/tools/schema'

/** How far `get_selection` describes the selection's children unless asked for more. */
const SELECTION_DEPTH = 1

export const getSelection = defineTool({
  name: 'get_selection',
  description:
    'Get the selected nodes: the place to start when the user points at layers. Returns each selected node with its direct children by default; children past the depth are counted as childCount. Use get_node or describe for deeper branches.',
  execution: { kind: 'sync', mutation: 'none' },
  exposure: { webmcp: false },
  input: v.strictObject({
    depth: v.optional(
      toolNumber(
        v.pipe(
          v.number(),
          v.integer(),
          v.minValue(0),
          v.description(
            `Levels of children to include (0 = selected nodes only). Default: ${SELECTION_DEPTH}`
          )
        )
      )
    )
  }),
  execute: (figma, { depth = SELECTION_DEPTH }) => {
    const selection = figma.currentPage.selection
    return { selection: selection.map((node) => nodeToResult(node, depth)) }
  }
})

export const selectNodes = defineTool({
  name: 'set_selection',

  description:
    'Select one or more nodes by ID, in place of what is selected, on the page the document shows; an empty list selects nothing. Returns the IDs that are selected then: a node inside another selected one is left out.',
  execution: { kind: 'async', mutation: 'view' },
  input: v.strictObject({
    ids: v.pipe(v.array(v.string()), v.description('Node IDs to select; [] clears the selection'))
  }),
  execute: async (figma, { ids }) => {
    for (const id of ids) if (!(await figma.getNodeByIdAsync(id))) return nodeNotFound(id)
    return { selected: figma.selectNodes(ids) }
  }
})
