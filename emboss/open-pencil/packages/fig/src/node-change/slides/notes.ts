import { partition } from 'es-toolkit/array'
import * as v from 'valibot'

/** The parts of Figma's Lexical notes that hold their text. */
interface NotesNode {
  type?: string
  text?: string
  children?: NotesNode[]
}
const notesNodeSchema: v.GenericSchema<NotesNode> = v.looseObject({
  type: v.optional(v.string()),
  text: v.optional(v.string()),
  children: v.optional(v.array(v.lazy(() => notesNodeSchema)))
})
const notesSchema = v.pipe(v.string(), v.parseJson(), v.object({ root: notesNodeSchema }))

function notesText(node: NotesNode): string {
  if (node.type === 'linebreak') return '\n'
  return node.text ?? (node.children ?? []).map(notesText).join('')
}

/** Notes as plain text, a line for each block; a list's items, nested ones too, are blocks. */
function notesLines(node: NotesNode): string[] {
  return (node.children ?? []).flatMap((child) => {
    if (child.type === 'list') return notesLines(child)
    const [lists, inline] = partition(child.children ?? [], ({ type }) => type === 'list')
    if (lists.length === 0) return [notesText(child)]
    const text = inline.map(notesText).join('')
    return [...(text ? [text] : []), ...lists.flatMap(notesLines)]
  })
}

export function extractNotes(value: unknown): string {
  const parsed = v.safeParse(notesSchema, value)
  return parsed.success ? notesLines(parsed.output.root).join('\n') : ''
}

/** The most of notes whose record still fits a text, at some 120 characters for each line. */
const MAX_RECORDED_LENGTH = 50_000_000
const MAX_RECORDED_LINES = 1_000_000

/** The record Figma's notes editor writes for plain paragraphs. Throws where they are too long. */
export function notesRecord(notes: string): string {
  // Said before running out of room for them, which would look like a shortage of memory.
  if (
    notes.length > MAX_RECORDED_LENGTH ||
    notes.split('\n', MAX_RECORDED_LINES + 1).length > MAX_RECORDED_LINES
  )
    throw new Error('These notes are too long for a file')
  const block = { direction: null, format: '', indent: 0, version: 1 }
  const paragraphs = notes.split('\n').map((text) => ({
    children: text
      ? [{ detail: 0, format: 0, mode: 'normal', style: '', text, type: 'text', version: 1 }]
      : [],
    ...block,
    type: 'paragraph',
    textFormat: 0,
    textStyle: ''
  }))
  return JSON.stringify({ root: { children: paragraphs, ...block, type: 'root' } })
}
