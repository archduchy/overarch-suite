import type { SceneNode } from '@open-pencil/scene-graph'

const PADDINGS = ['paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft'] as const

/** What an auto layout uses beyond a direction, the space between and around, and alignment. */
export interface LayoutExtras {
  /** The layers are spread over the whole length, so no one number is the space between them. */
  spread: boolean
  wrap: boolean
  readingDirection: boolean
  clips: boolean
  /** What only the settings popover holds: outlines that take space, stacking, text baselines. */
  settings: boolean
  /** The sides differ from the top and bottom, so one number cannot say the space around. */
  twoPaddings: boolean
  /** Every edge has a space of its own, or takes it from a variable. */
  fourPaddings: boolean
}

export function layoutExtras(node: SceneNode): LayoutExtras {
  const { paddingTop, paddingRight, paddingBottom, paddingLeft } = node
  const wrap = node.layoutWrap === 'WRAP'
  return {
    spread: node.primaryAxisAlign === 'SPACE_BETWEEN' && !wrap,
    wrap,
    readingDirection: node.layoutDirection !== 'AUTO',
    clips: node.clipsContent,
    settings:
      node.strokesIncludedInLayout ||
      node.itemReverseZIndex ||
      node.counterAxisAlign === 'BASELINE',
    twoPaddings: paddingLeft !== paddingTop,
    fourPaddings:
      paddingLeft !== paddingRight ||
      paddingTop !== paddingBottom ||
      PADDINGS.some((side) => side in node.boundVariables)
  }
}
