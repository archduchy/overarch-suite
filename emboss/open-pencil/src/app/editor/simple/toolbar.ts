import { useEventListener } from '@vueuse/core'
import { ref, type Ref } from 'vue'

import type { Tool } from '@open-pencil/core'

import type { ToolbarLayout } from '@/app/editor/toolbar/layout'

/** The tools of the simple toolbar; the shapes share one button, named by the first of them. */
const SIMPLE_TOOLS = [
  ['SELECT'],
  ['FRAME'],
  ['RECTANGLE', 'ELLIPSE', 'LINE', 'ARROW', 'POLYGON', 'STAR'],
  ['TEXT']
] as const satisfies readonly (readonly Tool[])[]

/** The tool that stands for the button all shapes share. */
export const SHAPES_TOOL: Tool = 'RECTANGLE'

/** Tools a key picks only while it is held: Space the hand, Z the zoom. */
const HELD_TOOLS: ReadonlySet<Tool> = new Set<Tool>(['HAND', 'ZOOM'])

/**
 * The simple toolbar, whatever the saved one holds, which it leaves alone. A tool picked by its key
 * joins it while in use, but not one held for a moment, as that would make the bar jump.
 */
export function simpleToolbarLayout(activeTool: Tool, holding = false): ToolbarLayout {
  const groups = SIMPLE_TOOLS.map((group): Tool[] => [...group])
  const known = groups.some((group) => group.includes(activeTool))
  if (!known && !(holding && HELD_TOOLS.has(activeTool))) groups.push([activeTool])
  return { groups, hidden: [] }
}

/** Whether a key that holds a tool is down. */
export function useHoldingTool(): Readonly<Ref<boolean>> {
  const holding = ref(false)
  const holds = (event: KeyboardEvent) => event.code === 'Space' || event.key.toLowerCase() === 'z'
  // Before the editor's own listener picks the tool.
  useEventListener(
    'keydown',
    (event: KeyboardEvent) => {
      if (holds(event)) holding.value = true
    },
    { capture: true }
  )
  useEventListener('keyup', (event: KeyboardEvent) => {
    if (holds(event)) holding.value = false
  })
  useEventListener('blur', () => {
    holding.value = false
  })
  return holding
}
