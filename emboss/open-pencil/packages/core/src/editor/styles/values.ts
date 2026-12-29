import { omit, pick } from 'es-toolkit/object'

import {
  TEXT_BINDABLE_FIELDS,
  type SceneGraph,
  type SceneNode,
  type SharedStyleKind,
  type SharedStyleType
} from '@open-pencil/scene-graph'
import { copyEffects, copyFills, copyLayoutGrids } from '@open-pencil/scene-graph/copy'
import { DEFAULT_LAYOUT_GRID_COLOR } from '@open-pencil/scene-graph/layout'
import { SHARED_STYLE_FIELDS } from '@open-pencil/scene-graph/shared-styles'
import { STROKE_LINE_KEYS } from '@open-pencil/scene-graph/strokes'

import { BLACK, DEFAULT_SHADOW_COLOR } from '#core/constants'
import { figmaFills, figmaStrokes } from '#core/figma-api/accessors/visual'
import { toFigmaEffect } from '#core/figma-api/effects'
import {
  effectBindings,
  setEffectBindings,
  setPaintBindings
} from '#core/figma-api/variables/bindings'

/** What a style made without a layer starts with, one of what its section's "+" adds. */
export function blankStyleValues(type: SharedStyleType): Partial<SceneNode> {
  if (type === 'FILL') {
    return {
      fills: [{ type: 'SOLID', color: { ...BLACK }, opacity: 1, visible: true }]
    }
  }
  if (type === 'EFFECT') {
    return {
      effects: [
        {
          type: 'DROP_SHADOW',
          color: { ...DEFAULT_SHADOW_COLOR },
          offset: { x: 0, y: 4 },
          radius: 4,
          spread: 0,
          visible: true
        }
      ]
    }
  }
  if (type === 'GRID') {
    return {
      layoutGrids: [
        {
          pattern: 'GRID',
          sectionSize: 10,
          color: { ...DEFAULT_LAYOUT_GRID_COLOR },
          visible: true
        }
      ]
    }
  }
  return {}
}

/** The values a style of `kind` takes from a layer: a stroke gives its paints, not its line. */
export function layerStyleValues(node: SceneNode, kind: SharedStyleKind): Partial<SceneNode> {
  if (kind === 'fill') return { fills: copyFills(node.fills) }
  if (kind === 'stroke') {
    return { fills: copyFills(node.strokes.map((stroke) => omit(stroke, [...STROKE_LINE_KEYS]))) }
  }
  if (kind === 'effect') return { effects: copyEffects(node.effects) }
  if (kind === 'grid') return { layoutGrids: copyLayoutGrids(node.layoutGrids) }
  return structuredClone(pick(node, [...SHARED_STYLE_FIELDS.text]))
}

/** Binds a new style to the variables the values it took from `source` follow. */
export function bindLayerStyleValues(
  graph: SceneGraph,
  style: SceneNode,
  source: SceneNode,
  kind: SharedStyleKind
): void {
  if (kind === 'fill') setPaintBindings(graph, style, 'fills', figmaFills(source, graph))
  if (kind === 'stroke') setPaintBindings(graph, style, 'fills', figmaStrokes(source, graph))
  if (kind === 'effect') {
    const bound = effectBindings(source)
    setEffectBindings(
      graph,
      style,
      source.effects.map((effect, index) =>
        effect.type === 'SHADER' ? null : toFigmaEffect(effect, bound.get(index))
      ),
      source
    )
  }
  if (kind !== 'text') return
  for (const field of TEXT_BINDABLE_FIELDS) {
    const variableId = source.boundVariables[field]
    if (variableId) graph.bindVariable(style.id, field, variableId)
  }
}
