import { omit } from 'es-toolkit/object'
import { isEmptyObject, isEqual } from 'es-toolkit/predicate'

import type { SceneNode, StyleRun } from '@open-pencil/scene-graph'
import { appendStyleRun } from '@open-pencil/scene-graph/text'
import { replacedFaceBinding } from '@open-pencil/scene-graph/variables'

import type { TextStyleKey } from './style'

/** The values of a character that a variable bound to each text field gives. */
const BOUND_VALUE_KEYS: Partial<Record<string, readonly TextStyleKey[]>> = {
  fontFamily: ['fontFamily'],
  // A face's name goes with it: a range under another family keeps none of its own.
  fontStyle: ['fontWeight', 'italic', 'fontStyle'],
  fontWeight: ['fontWeight', 'fontStyle'],
  fontSize: ['fontSize'],
  letterSpacing: ['letterSpacing'],
  lineHeight: ['lineHeight']
}

/**
 * What a variable bound to a text field of a whole layer changes in its characters, as Figma
 * binds all of them: no range keeps a value or a binding of its own for the field, and the text
 * leaves the text style that would set it. Null when the layer's characters need no change.
 */
export function layerBindingTextChanges(
  node: SceneNode,
  field: string,
  variableId: string
): Partial<SceneNode> | null {
  const keys = node.type === 'TEXT' ? BOUND_VALUE_KEYS[field] : undefined
  if (!keys) return null
  const replaced = replacedFaceBinding(field)
  const bindings = replaced ? [field, replaced] : [field]
  const styleRuns: StyleRun[] = []
  for (const run of node.styleRuns) {
    const { boundVariables: own, ...rest } = omit(run.style, [...keys, 'textStyleId'])
    // A range's bindings stand in place of the layer's, so one with others of its own names this.
    const others = omit(own ?? {}, bindings)
    const style = isEmptyObject(others)
      ? rest
      : { ...rest, boundVariables: { ...others, [field]: variableId } }
    appendStyleRun(styleRuns, run.start, run.length, style)
  }
  const changes: Partial<SceneNode> = {}
  if (!isEqual(styleRuns, node.styleRuns)) changes.styleRuns = styleRuns
  if (node.textStyleId) changes.textStyleId = null
  return isEmptyObject(changes) ? null : changes
}
