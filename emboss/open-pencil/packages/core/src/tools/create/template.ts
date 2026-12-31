import * as v from 'valibot'

import { errorMessage } from '@open-pencil/std/errors'

import type { FigmaAPI, FigmaNodeProxy } from '#core/figma-api'
import { graphOf } from '#core/figma-api/graph'
import { changeableLayer } from '#core/tools/ink/schema'
import { textFonts } from '#core/tools/modify/text'
import {
  defineTool,
  layoutGap,
  nodeIdInputSchema,
  NodeNotFoundError,
  nodeSummary,
  toolNumber,
  ToolRefusedError
} from '#core/tools/schema'

import { columnsLeft, fillCard, TemplateRow } from './template/fill'
import { readCSV, tableOf, type Table } from './template/table'

const MOST_ROWS = 500

/** How far below its template a new set of cards starts. */
const BELOW = 80

const inputSchema = v.strictObject({
  id: v.pipe(nodeIdInputSchema, v.description('The template: a card to copy, or a component')),
  csv: v.optional(
    v.pipe(v.string(), v.description('The table as CSV text; its first line names the columns'))
  ),
  rows: v.optional(
    v.pipe(
      v.array(v.record(v.string(), v.union([v.string(), v.number(), v.boolean(), v.null()]))),
      v.description('The table as [{"name":"Sword","price":120}, …], instead of csv')
    )
  ),
  columns: v.optional(
    toolNumber(
      v.pipe(v.number(), v.integer(), v.minValue(1), v.maxValue(100), v.description('Cards a row'))
    ),
    4
  ),
  gap: v.optional(layoutGap('Pixels between the cards'), 24),
  replace_id: v.optional(
    v.pipe(v.string(), v.description('Frame of an earlier call whose cards are replaced'))
  )
})

type Input = v.InferOutput<typeof inputSchema>

function readTable({ csv, rows }: Input): Table {
  if ((csv === undefined) === (rows === undefined)) throw new ToolRefusedError('Pass csv or rows')
  const table = csv === undefined ? tableOf(rows ?? []) : readCSV(csv)
  if (table.rows.length === 0) throw new ToolRefusedError('The table has no rows')
  if (table.rows.length > MOST_ROWS)
    throw new ToolRefusedError(
      `The table has ${table.rows.length} rows; one call fills at most ${MOST_ROWS}`
    )
  return table
}

function templateOf(figma: FigmaAPI, id: string): FigmaNodeProxy {
  const template = figma.getNodeById(id)
  if (!template) throw new NodeNotFoundError(id)
  if (template.type === 'PAGE' || template.type === 'COMPONENT_SET')
    throw new ToolRefusedError(
      `"${template.name}" is a ${template.type}; a template is one layer or one component`
    )
  if (template.type !== 'COMPONENT') changeableLayer(figma, id)
  return template
}

/** The frame of an earlier call, or a new one below the template. */
function cardsFrame(figma: FigmaAPI, template: FigmaNodeProxy, args: Input): FigmaNodeProxy {
  if (args.replace_id !== undefined) {
    changeableLayer(figma, args.replace_id)
    const frame = figma.getNodeById(args.replace_id)
    if (!frame) throw new NodeNotFoundError(args.replace_id)
    if (frame.type !== 'FRAME') throw new ToolRefusedError(`"${frame.name}" is not a frame`)
    const graph = graphOf(figma)
    if (frame.id === template.id || graph.isDescendant(template.id, frame.id))
      throw new ToolRefusedError('The template is inside the frame its cards would replace')
    return frame
  }
  const frame = figma.createFrame()
  const { x, y } = graphOf(figma).getAbsolutePosition(template.id)
  frame.name = `${template.name} cards`
  frame.x = x
  frame.y = y + template.height + BELOW
  frame.fills = []
  frame.clipsContent = false
  return frame
}

function layOut(frame: FigmaNodeProxy, template: FigmaNodeProxy, args: Input): void {
  frame.layoutMode = 'HORIZONTAL'
  frame.layoutWrap = 'WRAP'
  frame.itemSpacing = args.gap
  frame.counterAxisSpacing = args.gap
  frame.primaryAxisSizingMode = 'FIXED'
  frame.counterAxisSizingMode = 'AUTO'
  frame.resize(
    args.columns * template.width +
      (args.columns - 1) * args.gap +
      frame.paddingLeft +
      frame.paddingRight,
    frame.height
  )
}

function copyOf(template: FigmaNodeProxy): FigmaNodeProxy {
  if (template.type === 'COMPONENT') return template.createInstance()
  const card = template.clone()
  card.layoutPositioning = 'AUTO'
  card.layoutGrow = 0
  card.layoutAlign = 'INHERIT'
  return card
}

export const fillTemplate = defineTool({
  name: 'fill_template',
  description:
    'Make one card per row of a table from a template. {column} in a text becomes the value, in its style. A layer named {column} takes the value too: a text, a colour, another layer’s picture, or the component an instance swaps to; an empty value hides it. A layer named {column?} shows for yes and hides for no. Component properties fill by name.',
  execution: { kind: 'sync', mutation: 'document' },
  input: inputSchema,
  fonts: (figma, { id }) => {
    const template = figma.getNodeById(id)
    const texts = template?.findAll(({ type }) => type === 'TEXT') ?? []
    return [...textFonts(figma, id), ...texts.flatMap((text) => textFonts(figma, text.id))]
  },
  execute: (figma, args) => {
    const table = readTable(args)
    const template = templateOf(figma, args.id)
    const frame = cardsFrame(figma, template, args)
    const replaced = frame.children
    const used = new Set<string>()
    const missing = new Set<string>()
    const cards = table.rows.map((cells, index) => {
      const card = copyOf(template)
      frame.appendChild(card)
      try {
        fillCard(figma, card, new TemplateRow(table, index, used, missing))
      } catch (error) {
        throw new ToolRefusedError(`Row ${index + 1}: ${errorMessage(error)}`)
      }
      const title = String(cells[0] ?? '').trim()
      card.name = title === '' ? `${template.name} ${index + 1}` : title
      return nodeSummary(card)
    })
    for (const card of replaced) card.remove()
    layOut(frame, template, args)
    const unused = columnsLeft(table, used)
    return {
      id: frame.id,
      name: frame.name,
      cards,
      ...(unused.length > 0 && { unused_columns: unused }),
      ...(missing.size > 0 && { missing_columns: [...missing] })
    }
  }
})
