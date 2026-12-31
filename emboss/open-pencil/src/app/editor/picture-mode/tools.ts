import type { HotkeyChord } from '@tanstack/hotkeys'

/** The tools of picture mode. */
export type PictureTool =
  | 'move'
  | 'rectangle'
  | 'ellipse'
  | 'lasso'
  | 'polygon'
  | 'edge'
  | 'wand'
  | 'range'
  | 'quick'
  | 'brush'
  | 'pencil'
  | 'eraser'
  | 'bucket'
  | 'gradient'
  | 'eyedropper'
  | 'hand'
  | 'zoom'

export interface ToolGroup {
  /** The first is what the group shows until another of them is used. */
  tools: readonly [PictureTool, ...PictureTool[]]
  /** Picks the group's tool; with Shift it goes on to the next one of the group. */
  key: HotkeyChord
  nextKey?: HotkeyChord
}

export const TOOL_GROUPS: readonly ToolGroup[] = [
  { tools: ['move'], key: 'V' },
  { tools: ['rectangle', 'ellipse'], key: 'M', nextKey: 'Shift+M' },
  { tools: ['lasso', 'polygon', 'edge'], key: 'L', nextKey: 'Shift+L' },
  { tools: ['wand', 'range', 'quick'], key: 'W', nextKey: 'Shift+W' },
  { tools: ['brush', 'pencil'], key: 'B', nextKey: 'Shift+B' },
  { tools: ['eraser'], key: 'E' },
  { tools: ['bucket', 'gradient'], key: 'G', nextKey: 'Shift+G' },
  { tools: ['eyedropper'], key: 'I' },
  { tools: ['hand'], key: 'H' },
  { tools: ['zoom'], key: 'Z' }
]

/** Which groups stay side by side when the toolbar needs a second row, by their place. */
export const TOOL_CLUSTERS: readonly (readonly number[])[] = [
  [0, 1],
  [2, 3],
  [4, 5, 6],
  [7, 8, 9]
]

const PAINTING = ['brush', 'pencil', 'eraser'] as const
export type PaintingTool = (typeof PAINTING)[number]

export function isPaintingTool(tool: PictureTool): tool is PaintingTool {
  return PAINTING.some((painting) => painting === tool)
}

const SELECTING: ReadonlySet<PictureTool> = new Set([
  'rectangle',
  'ellipse',
  'lasso',
  'polygon',
  'edge',
  'wand',
  'range',
  'quick'
])

export const isSelectingTool = (tool: PictureTool): boolean => SELECTING.has(tool)

/** Tools that use the main color, for which Alt picks one from the picture. */
export const usesColor = (tool: PictureTool): boolean =>
  isPaintingTool(tool) || tool === 'bucket' || tool === 'gradient'
