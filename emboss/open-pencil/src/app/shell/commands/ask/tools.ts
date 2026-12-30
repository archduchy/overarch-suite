import { resolveEditorProfile, type Tool } from '@open-pencil/core'
import type { MessagesOf } from '@open-pencil/vue/i18n'

import type { EditorStore } from '@/app/editor/active-store'

import { PHRASES } from './phrases'

const TOOL_PREFIX = 'tool.'

/** Tools something is drawn with by dragging. */
const DRAWN: ReadonlySet<Tool> = new Set<Tool>([
  'RECTANGLE',
  'ELLIPSE',
  'LINE',
  'ARROW',
  'POLYGON',
  'STAR',
  'FRAME',
  'SECTION',
  'SHAPE_WITH_TEXT',
  'CONNECTOR'
])

export const toolAnswerId = (tool: Tool): string => `${TOOL_PREFIX}${tool}`

/** The tools phrases name and this document offers; a board has its own, a locked one few. */
export function askedTools(store: EditorStore, tools: readonly Tool[]): Tool[] {
  const offered = resolveEditorProfile(store.state).tools
  return tools.filter((tool) => toolAnswerId(tool) in PHRASES && (!offered || offered.has(tool)))
}

/** What to do with a tool once it is picked. */
export function toolAdvice(tool: Tool, ask: MessagesOf<'ask'>): string {
  if (tool === 'TEXT') return ask.toolText
  if (tool === 'PENCIL') return ask.toolPencil
  return DRAWN.has(tool) ? ask.toolDraw : ask.toolOther
}
