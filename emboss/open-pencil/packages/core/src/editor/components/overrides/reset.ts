import type { SceneNode } from '@open-pencil/scene-graph'
import {
  overrideClaim,
  overrideTarget,
  type OverridableField
} from '@open-pencil/scene-graph/instances'
import { effectBindingTarget, paintBindingTarget } from '@open-pencil/scene-graph/variables'

import { getNodeEditCapability } from '#core/editor/capabilities'
import { recordEdit } from '#core/editor/history/edit'
import type { EditorContext } from '#core/editor/types'
import { resetInstanceOverrides } from '#core/figma-api/overrides'

import { changedLayers } from './changed'

/** The properties of an instance that reset one at a time, in the order menus list them. */
export const INSTANCE_CHANGE_KINDS = [
  'component',
  'properties',
  'text',
  'textStyle',
  'fill',
  'stroke',
  'effects',
  'opacity',
  'cornerRadius',
  'visibility',
  'size',
  'layout',
  'layoutGuide',
  'shape',
  'variableModes',
  'prototype',
  'name',
  'lock'
] as const

export type InstanceChangeKind = (typeof INSTANCE_CHANGE_KINDS)[number]

const KIND_OF_FIELD = {
  name: 'name',
  locked: 'lock',
  visible: 'visibility',
  width: 'size',
  height: 'size',
  minWidth: 'size',
  maxWidth: 'size',
  minHeight: 'size',
  maxHeight: 'size',
  relativeWidth: 'size',
  relativeHeight: 'size',
  targetAspectRatio: 'size',
  text: 'text',
  styleRuns: 'text',
  textParagraphs: 'text',
  listSpacing: 'textStyle',
  fontSize: 'textStyle',
  fontFamily: 'textStyle',
  fontWeight: 'textStyle',
  italic: 'textStyle',
  fontStyle: 'textStyle',
  fontFeatures: 'textStyle',
  fontVariations: 'textStyle',
  opticalSizeFromFontSize: 'textStyle',
  letterSpacing: 'textStyle',
  lineHeight: 'textStyle',
  textCase: 'textStyle',
  textDecoration: 'textStyle',
  textDecorationStyle: 'textStyle',
  textDecorationThickness: 'textStyle',
  textUnderlineOffset: 'textStyle',
  textDecorationFills: 'textStyle',
  textDecorationSkipInk: 'textStyle',
  textAlignHorizontal: 'textStyle',
  textAlignVertical: 'textStyle',
  textAutoResize: 'textStyle',
  textTruncation: 'textStyle',
  textDirection: 'textStyle',
  maxLines: 'textStyle',
  leadingTrim: 'textStyle',
  paragraphSpacing: 'textStyle',
  paragraphIndent: 'textStyle',
  hangingList: 'textStyle',
  textStyleId: 'textStyle',
  fills: 'fill',
  fillStyleId: 'fill',
  strokes: 'stroke',
  strokeStyleId: 'stroke',
  strokeWeight: 'stroke',
  strokeAlign: 'stroke',
  strokeCap: 'stroke',
  strokeJoin: 'stroke',
  strokeMiterLimit: 'stroke',
  dashPattern: 'stroke',
  variableWidthPoints: 'stroke',
  independentStrokeWeights: 'stroke',
  borderTopWeight: 'stroke',
  borderRightWeight: 'stroke',
  borderBottomWeight: 'stroke',
  borderLeftWeight: 'stroke',
  effects: 'effects',
  effectStyleId: 'effects',
  opacity: 'opacity',
  blendMode: 'opacity',
  cornerRadius: 'cornerRadius',
  topLeftRadius: 'cornerRadius',
  topRightRadius: 'cornerRadius',
  bottomRightRadius: 'cornerRadius',
  bottomLeftRadius: 'cornerRadius',
  independentCorners: 'cornerRadius',
  cornerSmoothing: 'cornerRadius',
  layoutMode: 'layout',
  layoutDirection: 'layout',
  layoutWrap: 'layout',
  primaryAxisAlign: 'layout',
  counterAxisAlign: 'layout',
  primaryAxisSizing: 'layout',
  counterAxisSizing: 'layout',
  itemSpacing: 'layout',
  counterAxisSpacing: 'layout',
  paddingTop: 'layout',
  paddingRight: 'layout',
  paddingBottom: 'layout',
  paddingLeft: 'layout',
  strokesIncludedInLayout: 'layout',
  gridTemplateColumns: 'layout',
  gridTemplateRows: 'layout',
  gridColumnGap: 'layout',
  gridRowGap: 'layout',
  itemReverseZIndex: 'layout',
  gridPosition: 'layout',
  layoutGrow: 'layout',
  layoutAlignSelf: 'layout',
  clipsContent: 'layout',
  layoutGrids: 'layoutGuide',
  gridStyleId: 'layoutGuide',
  arcData: 'shape',
  pointCount: 'shape',
  starInnerRadius: 'shape',
  variableModes: 'variableModes',
  interactions: 'prototype',
  scrollDirection: 'prototype'
} as const satisfies Record<Exclude<OverridableField, 'boundVariables'>, InstanceChangeKind>

function kindOfField(field: string): InstanceChangeKind | undefined {
  return Object.hasOwn(KIND_OF_FIELD, field)
    ? KIND_OF_FIELD[field as keyof typeof KIND_OF_FIELD]
    : undefined
}

/** The property an override field changes; a binding counts as the property it binds. */
export function instanceChangeKind(field: string): InstanceChangeKind | undefined {
  const claim = overrideClaim(field)
  switch (claim?.kind) {
    case 'swap':
      return 'component'
    case 'assignment':
      return 'properties'
    case 'mode':
      return 'variableModes'
    case 'binding': {
      const paint = paintBindingTarget(claim.field)
      if (paint) return paint.list === 'fills' ? 'fill' : 'stroke'
      return effectBindingTarget(claim.field) ? 'effects' : kindOfField(claim.field)
    }
    default:
      return kindOfField(field)
  }
}

export function createResetPropertyActions(ctx: EditorContext) {
  /**
   * The unlocked instances and layers inside instances among the layers, leaving out a layer
   * inside another one of them, which is reset with it.
   */
  function resettable(selectedNodes: readonly SceneNode[]): SceneNode[] {
    const selected = new Set(selectedNodes.map((node) => node.id))
    return selectedNodes.filter(
      (node) =>
        overrideTarget(ctx.graph, node) !== undefined &&
        !ctx.graph.closest(node.id, (layer) => layer.locked) &&
        !(node.parentId && ctx.graph.closest(node.parentId, ({ id }) => selected.has(id))) &&
        getNodeEditCapability(ctx.graph, node.id).editable
    )
  }

  function changedKinds(node: SceneNode): Set<InstanceChangeKind> {
    const kinds = new Set<InstanceChangeKind>()
    for (const { fields } of changedLayers(ctx.graph, node))
      for (const field of fields) {
        const kind = instanceChangeKind(field)
        if (kind) kinds.add(kind)
      }
    return kinds
  }

  /** The properties the instances, or layers inside instances, change, in menu order. */
  function getInstanceChangeKinds(selectedNodes: readonly SceneNode[]): InstanceChangeKind[] {
    const changed = new Set(resettable(selectedNodes).flatMap((node) => [...changedKinds(node)]))
    return INSTANCE_CHANGE_KINDS.filter((kind) => changed.has(kind))
  }

  /**
   * Resets one property: the layers and everything inside them take it from their component
   * again, and keep their other changes.
   */
  function resetInstanceChange(selectedNodes: readonly SceneNode[], kind: InstanceChangeKind) {
    const nodes = resettable(selectedNodes).filter((node) => changedKinds(node).has(kind))
    if (nodes.length === 0) return
    const { graph } = ctx
    recordEdit(ctx, { label: 'Reset property', selection: 'restore' }, () => {
      for (const { id } of nodes) {
        const node = graph.getNode(id)
        if (!node) continue
        resetInstanceOverrides(graph, node, (field) => instanceChangeKind(field) === kind)
        ctx.runLayoutForNode(id)
      }
      ctx.runLayoutForParents(nodes.map((node) => node.parentId ?? ctx.state.currentPageId))
      ctx.setSelectedIds(
        new Set([...ctx.state.selectedIds].filter((id) => graph.getNode(id) !== undefined))
      )
    })
    ctx.requestRender()
  }

  return { getInstanceChangeKinds, resetInstanceChange }
}
