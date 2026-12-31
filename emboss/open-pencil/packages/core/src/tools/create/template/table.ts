import { uniq } from 'es-toolkit'

import { ToolRefusedError } from '#core/tools/schema'

/** What one cell of a table holds; a CSV holds only text. */
export type CellValue = string | number | boolean | null

export interface Table {
  columns: string[]
  rows: CellValue[][]
}

const SEPARATORS = [',', ';', '\t'] as const

/** The separator a CSV's first line uses most outside quotes. */
function separatorOf(csv: string): string {
  const heading = /^(?:"(?:[^"]|"")*"|[^"\r\n])*/.exec(csv)?.[0].replaceAll(/"(?:[^"]|"")*"/g, '')
  const uses = (separator: string) => (heading ?? '').split(separator).length
  return SEPARATORS.reduce((most, next) => (uses(next) > uses(most) ? next : most))
}

/** The records of a CSV. A quoted cell may hold separators, line breaks, and doubled quotes. */
function recordsOf(csv: string): string[][] {
  const separator = separatorOf(csv)
  const cell = new RegExp(`"((?:[^"]|"")*)"|([^${separator}\\r\\n]*)`, 'y')
  const records: string[][] = []
  let record: string[] = []
  let at = 0
  while (at <= csv.length) {
    cell.lastIndex = at
    const read = cell.exec(csv)
    if (!read) break
    record.push(read.at(1)?.replaceAll('""', '"') ?? read.at(2)?.trim() ?? '')
    at = cell.lastIndex
    if (csv[at] === separator) {
      at++
      continue
    }
    const line = records.length + 1
    if (at < csv.length && csv[at] !== '\r' && csv[at] !== '\n')
      throw new ToolRefusedError(`Record ${line} of the CSV has text after a closing quote`)
    records.push(record)
    record = []
    at += csv.startsWith('\r\n', at) ? 2 : 1
  }
  return records.filter((cells) => cells.some((text) => text !== ''))
}

/** Reads a CSV whose first record names the columns. */
export function readCSV(csv: string): Table {
  const [columns, ...rows] = recordsOf(csv.replace(/^\uFEFF/, ''))
  if (!columns) throw new ToolRefusedError('The CSV is empty')
  const long = rows.findIndex((row) => row.length > columns.length)
  if (long !== -1)
    throw new ToolRefusedError(
      `Row ${long + 1} of the CSV has ${rows[long].length} cells for ${columns.length} columns; put quotes round a cell that holds the separator`
    )
  return { columns, rows: rows.map((row) => columns.map((_, index) => row[index] ?? '')) }
}

/** The table of `records`, with a column for every name any of them has. */
export function tableOf(records: Record<string, CellValue>[]): Table {
  const columns = uniq(records.flatMap((record) => Object.keys(record)))
  return {
    columns,
    rows: records.map((record) =>
      columns.map((name) => (Object.hasOwn(record, name) ? record[name] : null))
    )
  }
}
