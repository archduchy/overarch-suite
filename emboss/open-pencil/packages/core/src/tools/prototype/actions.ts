import type {
  Easing,
  SceneGraph,
  SceneNode,
  Variable,
  VariableType,
  VariableValue
} from '@open-pencil/scene-graph'
import { colorToHex8 } from '@open-pencil/scene-graph/color'
import {
  defaultPrototypeTransition,
  isScreen,
  MAX_ACTION_DEPTH,
  type PrototypeAction,
  type PrototypeSetMode,
  type PrototypeSetVariable,
  type PrototypeTransition
} from '@open-pencil/scene-graph/prototype'
import {
  transitionDirection,
  transitionKind,
  transitionStyle
} from '@open-pencil/scene-graph/slides'
import {
  formatVariableFormula,
  formulaTypeOf,
  isEasing,
  motionFromSpec,
  motionToSpec,
  parseFormulaValue
} from '@open-pencil/scene-graph/variables'

import { figmaEasing } from '#core/figma-api/variables/easing'
import { storedLiteral } from '#core/figma-api/variables/values'
import { collectionNamed, liveVariableNamed, modeNamed } from '#core/tools/variables/lookup'
import { parseVariableValue } from '#core/tools/variables/values'

import type { ActionSpec } from './schema'

/** A layer by its ID, or an error that names it. */
export function prototypeLayer(graph: SceneGraph, id: string): SceneNode {
  const node = graph.getNode(id)
  if (!node) throw new Error(`Layer "${id}" not found`)
  return node
}

function transitionFrom(graph: SceneGraph, spec: ActionSpec): PrototypeTransition {
  const { do: action, animation = 'NONE', direction = 'LEFT', duration, easing } = spec
  if ((animation === 'SCROLL_ANIMATE') !== (action === 'SCROLL_TO') && animation !== 'NONE')
    throw new Error(
      action === 'SCROLL_TO'
        ? 'SCROLL_TO takes the animation SCROLL_ANIMATE or NONE'
        : `The animation SCROLL_ANIMATE is for SCROLL_TO, not ${action}`
    )
  const motion = motionFromSpec(graph, { duration, easing }, defaultPrototypeTransition())
  const style = animation === 'SCROLL_ANIMATE' ? animation : transitionStyle(animation, direction)
  return { ...motion, style }
}

function variableToSet(graph: SceneGraph, ref: string | undefined): Variable {
  if (!ref) throw new Error('SET_VARIABLE needs a variable, the ID or name of the one it sets')
  return liveVariableNamed(graph, ref)
}

function setVariableFrom(graph: SceneGraph, spec: ActionSpec): PrototypeSetVariable {
  const { value: text, formula } = spec
  const { id, name, type, collectionId } = variableToSet(graph, spec.variable)
  const made = (value: VariableValue): PrototypeSetVariable => ({
    type: 'SET_VARIABLE',
    variableId: id,
    value
  })
  if ((text === undefined) === (formula === undefined))
    throw new Error('SET_VARIABLE needs exactly one of value or formula')
  if (formula !== undefined) {
    const wanted = formulaTypeOf(type)
    if (!wanted) throw new Error(`${name} is ${type}, which takes a value rather than a formula`)
    return made(parseFormulaValue(graph, formula, { type: wanted, name, collectionId }))
  }
  const parsed = parseVariableValue(type, text ?? '', graph.documentColorSpace)
  if ('error' in parsed) throw new Error(parsed.error)
  const value = storedLiteral(type, parsed.value)
  if (value === undefined) throw new Error(`"${text}" does not fit ${name} (${type})`)
  return made(value)
}

function setModeFrom(graph: SceneGraph, { collection, mode }: ActionSpec): PrototypeSetMode {
  if (!collection || !mode) throw new Error('SET_VARIABLE_MODE needs a collection and a mode of it')
  const found = collectionNamed(graph, collection)
  return {
    type: 'SET_VARIABLE_MODE',
    collectionId: found.id,
    modeId: modeNamed(found, mode).modeId
  }
}

function conditionalFrom(
  graph: SceneGraph,
  source: SceneNode,
  { blocks }: ActionSpec,
  depth: number
): PrototypeAction {
  if (!blocks) throw new Error('CONDITIONAL needs blocks')
  if (depth >= MAX_ACTION_DEPTH)
    throw new Error(`Conditionals nest at most ${MAX_ACTION_DEPTH} deep`)
  return {
    type: 'CONDITIONAL',
    blocks: blocks.map(({ if: condition, actions }, index) => {
      if (condition === undefined && (index === 0 || index < blocks.length - 1))
        throw new Error('Only the last of several blocks may leave out its if, as the else')
      return {
        condition:
          condition === undefined
            ? null
            : parseFormulaValue(graph, condition, { type: 'BOOLEAN', name: 'a condition' }),
        actions: actions.map((action) => actionFrom(graph, source, action, depth + 1))
      }
    })
  }
}

/** The action a call asks for, or an error that says what it needs. */
export function actionFrom(
  graph: SceneGraph,
  source: SceneNode,
  spec: ActionSpec,
  depth = 0
): PrototypeAction {
  const { do: action, target: targetId, url, keepScroll } = spec
  if (action === 'BACK' || action === 'CLOSE') return { type: action }
  if (action === 'URL') {
    if (!url) throw new Error('A URL action needs a url')
    return { type: 'URL', url }
  }
  if (action === 'SET_VARIABLE') return setVariableFrom(graph, spec)
  if (action === 'SET_VARIABLE_MODE') return setModeFrom(graph, spec)
  if (action === 'CONDITIONAL') return conditionalFrom(graph, source, spec, depth)
  if (!targetId) throw new Error(`${action} needs a target, the ID of the layer it goes to`)
  const target = prototypeLayer(graph, targetId)
  const { name } = target
  if (action === 'CHANGE_TO') {
    if (graph.getNode(target.parentId ?? '')?.type !== 'COMPONENT_SET')
      throw new Error(`CHANGE_TO needs a variant as its target; ${targetId} is not one`)
  } else if (action !== 'SCROLL_TO' && !isScreen(graph, target))
    throw new Error(
      `${action} needs a top-level frame as its target; ${targetId} (${name}) is not one`
    )
  if (targetId === source.id) throw new Error('A layer cannot link to itself')
  return {
    type: 'NODE',
    targetId,
    navigation: action,
    transition: transitionFrom(graph, spec),
    ...(keepScroll ? { preserveScroll: true } : {})
  }
}

/** An animation as `set_interactions` takes it. */
function animationOutline(graph: SceneGraph, { style, ...motion }: PrototypeTransition) {
  if (style === 'NONE') return { animation: style }
  const timing = motionToSpec(graph, motion)
  if (style === 'SCROLL_ANIMATE') return { animation: style, ...timing }
  const direction = transitionDirection(style)
  return { animation: transitionKind(style), ...(direction ? { direction } : {}), ...timing }
}

/** An easing as `set_interactions` takes one: a preset by name, or a curve as CSS writes it. */
function easingOutline(easing: Easing) {
  const { type, easingFunctionCubicBezier: bezier } = figmaEasing(easing)
  if (type === 'CUSTOM_SPRING') return { expression: type }
  if (type !== 'CUSTOM_CUBIC_BEZIER' || !bezier) return { value: type }
  return { value: `cubic-bezier(${[bezier.x1, bezier.y1, bezier.x2, bezier.y2].join(', ')})` }
}

/**
 * What a variable is set to, as `set_interactions` takes it; an expression only a file or a script
 * can make, by its name in Figma's files.
 */
function valueOutline(graph: SceneGraph, value: VariableValue, type: VariableType | undefined) {
  if (isEasing(value)) return easingOutline(value)
  if (typeof value !== 'object') return { value: type === 'TIMING' ? `${value}s` : String(value) }
  if ('aliasId' in value) return { formula: formatVariableFormula(graph, value) }
  if (!('expression' in value)) return { value: colorToHex8(value) }
  if (value.expression === 'FORMULA') return { formula: formatVariableFormula(graph, value) }
  return { expression: value.expression === 'UNSUPPORTED' ? value.function : value.expression }
}

function setVariableOutline(graph: SceneGraph, action: PrototypeSetVariable) {
  const variable = graph.variables.get(action.variableId ?? '')
  return {
    do: action.type,
    variable: action.variableId,
    variableName: variable?.name ?? null,
    ...(action.value === null ? {} : valueOutline(graph, action.value, variable?.type))
  }
}

function setModeOutline(graph: SceneGraph, { type, collectionId, modeId }: PrototypeSetMode) {
  const collection = graph.variableCollections.get(collectionId ?? '')
  return {
    do: type,
    collection: collectionId,
    collectionName: collection?.name ?? null,
    mode: modeId,
    modeName: collection?.modes.find((mode) => mode.modeId === modeId)?.name ?? null
  }
}

/** A condition as its formula; one that is not a formula, by its name in Figma's files. */
function conditionOutline(graph: SceneGraph, condition: VariableValue | null) {
  if (condition === null) return {}
  const outline = valueOutline(graph, condition, 'BOOLEAN')
  if ('formula' in outline) return { if: outline.formula }
  return 'value' in outline ? { if: outline.value } : { ifExpression: outline.expression }
}

/** An action as `set_interactions` takes it; one it does not make, by its name in Figma's files. */
export function actionOutline(graph: SceneGraph, action: PrototypeAction): object {
  switch (action.type) {
    case 'NODE':
      return {
        do: action.navigation,
        target: action.targetId,
        targetName: graph.getNode(action.targetId ?? '')?.name ?? null,
        ...animationOutline(graph, action.transition),
        ...(action.preserveScroll ? { keepScroll: true } : {})
      }
    case 'URL':
      return { do: action.type, url: action.url }
    case 'SET_VARIABLE':
      return setVariableOutline(graph, action)
    case 'SET_VARIABLE_MODE':
      return setModeOutline(graph, action)
    case 'CONDITIONAL':
      return {
        do: action.type,
        blocks: action.blocks.map(({ condition, actions }) => ({
          ...conditionOutline(graph, condition),
          actions: actions.map((inner) => actionOutline(graph, inner))
        }))
      }
    case 'OTHER':
      return { do: action.kind, notPlayed: true }
    default:
      return { do: action.type }
  }
}
