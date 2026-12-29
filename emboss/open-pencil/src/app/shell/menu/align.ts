/** Arrange → Align's menu items, each with the axis and edge it moves the selection to. */
export const ALIGN_ITEMS = {
  'arrange.align-left': ['horizontal', 'min'],
  'arrange.align-center': ['horizontal', 'center'],
  'arrange.align-right': ['horizontal', 'max'],
  'arrange.align-top': ['vertical', 'min'],
  'arrange.align-middle': ['vertical', 'center'],
  'arrange.align-bottom': ['vertical', 'max']
} as const

export type AlignItemId = keyof typeof ALIGN_ITEMS
