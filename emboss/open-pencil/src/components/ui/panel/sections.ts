/**
 * The properties panel's sections by the stable name each carries in `data-section`, with the tab
 * that holds it. The search and the tour lead to a section by this name, so a name stays when a
 * section's label, place, or markup changes.
 */
export const SECTION_TABS = {
  appearance: 'design',
  behaviour: 'design',
  'component-properties': 'design',
  components: 'design',
  connector: 'design',
  constraints: 'design',
  document: 'design',
  effects: 'design',
  export: 'design',
  fill: 'design',
  'frame-preset': 'design',
  icon: 'design',
  layout: 'design',
  'layout-guides': 'design',
  lottie: 'design',
  mask: 'design',
  page: 'design',
  picture: 'design',
  position: 'design',
  scale: 'design',
  'selection-colors': 'design',
  shape: 'design',
  'slide-size': 'design',
  slots: 'design',
  spec: 'design',
  status: 'design',
  statuses: 'design',
  sticky: 'design',
  stroke: 'design',
  styles: 'design',
  typography: 'design',
  variables: 'design',
  variants: 'design',
  device: 'prototype',
  'flow-start': 'prototype',
  flows: 'prototype',
  interactions: 'prototype',
  scroll: 'prototype',
  'motion-animations': 'motion',
  'slide-animations': 'animate',
  'slide-transition': 'animate'
} as const satisfies Record<string, string>

export type SectionName = keyof typeof SECTION_TABS
