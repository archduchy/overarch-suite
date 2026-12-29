import type { SceneGraph, SceneNode } from '@open-pencil/scene-graph'
import { colorToHex8 } from '@open-pencil/scene-graph/color'
import {
  specTableCellFields,
  specTableFields,
  specTableRowFields,
  specTableSwatchFields,
  specTableTextFields
} from '@open-pencil/scene-graph/generated'
import type { SpecDrawing } from '@open-pencil/scene-graph/specs'
import {
  getVariablesForCollection,
  lookupCollection,
  modesDefaultFirst,
  resolveVariable
} from '@open-pencil/scene-graph/variables'

import { textAutoResizeChanges } from '#core/layout/text/auto-resize'

import { tokenValueOf, type TokenValue } from './inline'

/** The component a `::tokens{collection="…"}` block is written as. */
export const SPEC_TOKENS_COMPONENT = 'tokens'

/** A `::tokens` table: its collection's variables, one row each, with a column per mode. */
export interface TokenTable {
  id: string
  name: string
  modes: string[]
  rows: { id: string; name: string; values: TokenValue[] }[]
}

/** The table a `::tokens` block shows for the collection `ref` names; null for none. */
export function tokenTable(graph: SceneGraph, ref: string): TokenTable | null {
  const found = lookupCollection(graph, ref)
  if (found.kind !== 'found') return null
  const collection = found.value
  const modes = modesDefaultFirst(collection)
  return {
    id: collection.id,
    name: collection.name,
    modes: modes.map((mode) => mode.name),
    rows: getVariablesForCollection(graph, collection.id).map((variable) => ({
      id: variable.id,
      name: variable.name,
      values: modes.map((mode) =>
        tokenValueOf(variable, resolveVariable(graph, variable.id, mode.modeId))
      )
    }))
  }
}

/** What a table shows, one line per row, to tell whether drawing it again would change it. */
export function tokenTableText(table: TokenTable): string {
  return [
    tokenTableHeader(table),
    ...table.rows.map((row) => [row.name, ...row.values.map(cellText)].join('\t'))
  ].join('\n')
}

/** The first line of `tokenTableText`: the collection and its modes. */
export const tokenTableHeader = ({ name, modes }: TokenTable): string => [name, ...modes].join('\t')

/** What a table takes as it is drawn, told without drawing it or writing its text. */
export function tokenTableSize({ name, modes, rows }: TokenTable): SpecDrawing {
  let layers = 1 + 2 * (1 + modes.length)
  // A word names its cell and its own layer too.
  let characters =
    3 * (name.length + modes.reduce((sum, mode) => sum + mode.length, 0)) + name.length
  for (const row of rows) {
    layers += 3
    characters += 4 * row.name.length
    for (const value of row.values) {
      layers += value.color ? 3 : 2
      characters += (value.color ? 4 : 3) * value.text.length
    }
  }
  return { layers, characters }
}

/** A value's cell as `tokenTableText` writes it: its text, after its swatch's colour if any. */
function cellText(value: TokenValue): string {
  return value.color ? `${colorToHex8(value.color)} ${value.text}` : value.text
}

function cell(graph: SceneGraph, rowId: string, name: string): SceneNode {
  return graph.createNode('FRAME', rowId, { name, ...specTableCellFields() })
}

function words(
  graph: SceneGraph,
  parentId: string,
  text: string,
  kind: 'header' | 'name' | 'value'
): SceneNode {
  return graph.createNode('TEXT', parentId, { name: text, text, ...specTableTextFields(kind) })
}

/** What drawing a table changes: how much that is, and the changes themselves. */
interface TableDrawing {
  layers: number
  characters: number
  runs: number
  readonly steps: (() => void)[]
  /** The rows there are already that change. */
  readonly rows: string[]
}

const drawnWords = (layers: readonly SceneNode[]) => layers.find(({ type }) => type === 'TEXT')
const drawnSwatch = (layers: readonly SceneNode[]) =>
  layers.find(({ type }) => type === 'RECTANGLE')

/** Fields written for a cell that stays: the names and text of its layers, its colour, and sizes. */
const CELL_FIELDS = 8
/** A row moves with those above it. */
const ROW_FIELDS = 1

type CellKind = 'header' | 'name' | 'value'

/** Draws a value into its cell: its text, after a swatch of its colour if it has one. */
function fillCell(graph: SceneGraph, boxId: string, value: TokenValue, kind: CellKind): void {
  if (value.color)
    graph.createNode('RECTANGLE', boxId, {
      name: value.text,
      ...specTableSwatchFields(value.color)
    })
  words(graph, boxId, value.text, kind)
}

function createCell(graph: SceneGraph, rowId: string, value: TokenValue, kind: CellKind): void {
  fillCell(graph, cell(graph, rowId, value.text).id, value, kind)
}

/** Has a cell that is there show a value, where it shows another. */
function planCell(
  graph: SceneGraph,
  box: SceneNode,
  value: TokenValue,
  kind: CellKind,
  plan: TableDrawing
): void {
  const layers = graph.getChildren(box.id)
  if (drawnCellText(layers) === cellText(value)) return
  const text = drawnWords(layers)
  const swatch = drawnSwatch(layers)
  plan.characters += 4 * value.text.length
  if (!text || Boolean(swatch) !== Boolean(value.color)) {
    plan.layers += value.color ? 2 : 1
    plan.steps.push(() => {
      for (const layer of layers) graph.deleteNode(layer.id)
      graph.updateNode(box.id, { name: value.text })
      fillCell(graph, box.id, value, kind)
    })
    return
  }
  plan.runs += CELL_FIELDS
  plan.steps.push(() => {
    graph.updateNode(box.id, { name: value.text })
    const words = { name: value.text, text: value.text }
    // Where nothing measures text, layout leaves one with a size as it is.
    graph.updateNode(text.id, { ...words, ...textAutoResizeChanges(graph, text, words) })
    if (swatch && value.color)
      graph.updateNode(swatch.id, { name: value.text, ...specTableSwatchFields(value.color) })
  })
}

interface DrawnRow {
  readonly name: string
  readonly isHeader: boolean
  readonly cells: readonly TokenValue[]
}

function cellKind({ isHeader }: DrawnRow, index: number): CellKind {
  if (isHeader) return 'header'
  return index === 0 ? 'name' : 'value'
}

function planRow(graph: SceneGraph, row: SceneNode, wanted: DrawnRow, plan: TableDrawing): void {
  const boxes = graph.getChildren(row.id)
  const before = plan.steps.length
  plan.runs += ROW_FIELDS
  if (row.name !== wanted.name)
    plan.steps.push(() => graph.updateNode(row.id, { name: wanted.name }))
  wanted.cells.forEach((value, index) => {
    const box = boxes.at(index)
    const kind = cellKind(wanted, index)
    if (box) planCell(graph, box, value, kind, plan)
    else planNewCell(graph, row.id, value, kind, plan)
  })
  for (const box of boxes.slice(wanted.cells.length))
    plan.steps.push(() => graph.deleteNode(box.id))
  if (plan.steps.length > before) plan.rows.push(row.id)
}

function planNewCell(
  graph: SceneGraph,
  rowId: string,
  value: TokenValue,
  kind: CellKind,
  plan: TableDrawing
): void {
  plan.layers += value.color ? 3 : 2
  plan.characters += (value.color ? 4 : 3) * value.text.length
  plan.steps.push(() => createCell(graph, rowId, value, kind))
}

function planNewRow(
  graph: SceneGraph,
  frameId: string,
  wanted: DrawnRow,
  plan: TableDrawing
): () => string {
  const { name, isHeader, cells } = wanted
  let id = ''
  plan.layers += 1 + cells.reduce((sum, value) => sum + (value.color ? 3 : 2), 0)
  plan.characters +=
    name.length + cells.reduce((sum, value) => sum + (value.color ? 4 : 3) * value.text.length, 0)
  plan.steps.push(() => {
    id = graph.createNode('FRAME', frameId, { name, ...specTableRowFields(isHeader) }).id
    cells.forEach((value, index) => createCell(graph, id, value, cellKind(wanted, index)))
  })
  return () => id
}

/** The rows drawn already that go on showing the same variable, by its name, then by its place. */
function matchRows(
  drawn: readonly SceneNode[],
  rows: readonly DrawnRow[]
): (SceneNode | undefined)[] {
  const byName = new Map<string, SceneNode[]>()
  for (const row of drawn.toReversed()) {
    const others = byName.get(row.name)
    if (others) others.push(row)
    else byName.set(row.name, [row])
  }
  const matched = rows.map((row) => byName.get(row.name)?.pop())
  const used = new Set(matched)
  const left = drawn.filter((row) => !used.has(row))
  return matched.map((row) => row ?? left.shift())
}

interface TablePlan {
  readonly size: SpecDrawing
  readonly isNeeded: boolean
  /** The rows that change where all others stay as they are; null where rows come, go, or move. */
  readonly changedRows: readonly string[] | null
  readonly draw: () => void
}

/**
 * Plans `table` in `frame`, in place of what it shows: a header row of the collection and its
 * modes, then a row per variable, a colour after a swatch. Rows and cells that are there already
 * stay and only show what changed: a shared document remembers every layer it ever held, so
 * drawing all of them anew would take as much again for each new value. The rows of the variables
 * in `left` stay as they are now, or missing.
 */
export function planTokenTable(
  graph: SceneGraph,
  frame: SceneNode,
  table: TokenTable,
  left: ReadonlySet<string> = new Set()
): TablePlan {
  const plan: TableDrawing = { layers: 0, characters: 0, runs: 0, steps: [], rows: [] }
  const word = (text: string): TokenValue => ({ text, color: null })
  const [header, ...drawn] = graph.getChildren(frame.id)
  const title: DrawnRow = {
    name: table.name,
    isHeader: true,
    cells: [table.name, ...table.modes].map(word)
  }
  const rows = table.rows.map(({ name, values }): DrawnRow => ({
    name,
    isHeader: false,
    cells: [word(name), ...values]
  }))
  const order: (() => string)[] = []
  let isLonger = false
  const place = (row: SceneNode | undefined, wanted: DrawnRow) => {
    if (row) {
      planRow(graph, row, wanted, plan)
      order.push(() => row.id)
    } else {
      isLonger = true
      order.push(planNewRow(graph, frame.id, wanted, plan))
    }
  }
  const isLeft = (index: number) => left.has(table.rows[index].id)
  const names = new Set(drawn.map((row) => row.name))
  const shown = rows
    .map((row, index) => ({ row, isLeft: isLeft(index) }))
    .filter((entry) => !entry.isLeft || names.has(entry.row.name))
  const matched = matchRows(
    drawn,
    shown.map((entry) => entry.row)
  )
  place(header, title)
  shown.forEach((entry, index) => {
    const row = matched[index]
    if (!entry.isLeft) place(row, entry.row)
    else if (row) order.push(() => row.id)
  })
  const kept = new Set(matched)
  const gone = drawn.filter((row) => !kept.has(row))
  const isRearranged =
    isLonger || gone.length > 0 || order.some((idOf, index) => frame.childIds[index] !== idOf())
  return {
    isNeeded: plan.steps.length > 0 || isRearranged,
    changedRows: isRearranged ? null : plan.rows,
    size: { layers: plan.layers, characters: plan.characters, runs: plan.runs },
    draw() {
      graph.updateNode(frame.id, specTableFields())
      for (const row of gone) graph.deleteNode(row.id)
      for (const step of plan.steps) step()
      order.forEach((idOf, index) => {
        const id = idOf()
        if (graph.getNode(frame.id)?.childIds[index] !== id)
          graph.insertChildAt(id, frame.id, index)
      })
    }
  }
}

/** Draws `table` into `frame`, in place of what it shows. */
export function drawTokenTable(graph: SceneGraph, frame: SceneNode, table: TokenTable): void {
  planTokenTable(graph, frame, table).draw()
}

const drawnRowText = (graph: SceneGraph, row: SceneNode): string =>
  graph
    .getChildren(row.id)
    .map((box) => drawnCellText(graph.getChildren(box.id)))
    .join('\t')

/** What `frame` shows now, as `tokenTableText` writes a table. */
export function drawnTokenTableText(graph: SceneGraph, frame: SceneNode): string {
  return graph
    .getChildren(frame.id)
    .map((row) => drawnRowText(graph, row))
    .join('\n')
}

/** Its first line alone. */
export function drawnTokenTableHeader(graph: SceneGraph, frame: SceneNode): string {
  const header = graph.getChildren(frame.id).at(0)
  return header ? drawnRowText(graph, header) : ''
}

/** A drawn cell as `cellText` writes one: its swatch's colour and opacity, then its words. */
function drawnCellText(layers: readonly SceneNode[]): string {
  const words = drawnWords(layers)?.text ?? ''
  const fill = drawnSwatch(layers)?.fills[0]
  if (fill?.type !== 'SOLID') return words
  return `${colorToHex8({ ...fill.color, a: fill.opacity })} ${words}`
}
