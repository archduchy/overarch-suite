import type { InstanceChangeKind } from '@open-pencil/core'

/** The menu message that names resetting each property of an instance. */
export const INSTANCE_CHANGE_LABELS = {
  component: 'resetComponent',
  properties: 'resetProperties',
  text: 'resetText',
  textStyle: 'resetTextStyle',
  fill: 'resetFill',
  stroke: 'resetStroke',
  effects: 'resetEffects',
  opacity: 'resetOpacity',
  cornerRadius: 'resetCornerRadius',
  visibility: 'resetVisibility',
  size: 'resetSize',
  layout: 'resetLayout',
  layoutGuide: 'resetLayoutGuide',
  shape: 'resetShape',
  variableModes: 'resetVariableModes',
  prototype: 'resetPrototype',
  name: 'resetName',
  lock: 'resetLock'
} as const satisfies Record<InstanceChangeKind, string>

export type InstanceChangeLabel = (typeof INSTANCE_CHANGE_LABELS)[InstanceChangeKind]
