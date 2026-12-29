import { pick } from 'es-toolkit/object'
import { isEmptyObject } from 'es-toolkit/predicate'

import { namesWeight, parseFontStyle, standardStyleName, styleSpelling } from '../font-style'
import type { SceneGraph } from '../graph'
import { rangeFontStyle } from '../shared-styles'
import type { CharacterStyleOverride, SceneNode } from '../types'
import type { VariableBindings } from './style-bindings'

/** The fields that pick a text's face, which its bound family, style, or weight set. */
export const FACE_VALUE_FIELDS = [
  'fontFamily',
  'fontWeight',
  'italic',
  'fontStyle'
] as const satisfies readonly (keyof SceneNode)[]

export type FaceValues = Pick<SceneNode, (typeof FACE_VALUE_FIELDS)[number]>

/** The fields a variable binds a text's face through: its family, and its style or its weight. */
export const FACE_BINDING_FIELDS = [
  'fontFamily',
  'fontStyle',
  'fontWeight'
] as const satisfies readonly (keyof SceneNode)[]

export type FaceBindingField = (typeof FACE_BINDING_FIELDS)[number]

const FACE_BINDINGS: ReadonlySet<string> = new Set(FACE_BINDING_FIELDS)

export function isFaceBindingField(field: string): field is FaceBindingField {
  return FACE_BINDINGS.has(field)
}

/**
 * The binding a new one of `field` takes the place of: a face is bound by its style's name or by
 * its weight, as Figma's one weight field takes a string or a number variable, never by both.
 */
export function replacedFaceBinding(field: string): FaceBindingField | null {
  if (field === 'fontStyle') return 'fontWeight'
  return field === 'fontWeight' ? 'fontStyle' : null
}

/** The bindings an edit to these fields lets go: a family's, or a face's by style and weight. */
export function faceBindingsEditedBy(changes: Partial<FaceValues>): FaceBindingField[] {
  const edited: FaceBindingField[] = []
  if ('fontFamily' in changes) edited.push('fontFamily')
  if ('fontWeight' in changes || 'italic' in changes || changes.fontStyle)
    edited.push('fontStyle', 'fontWeight')
  return edited
}

/** The face values each binding of a face's style or weight picks: a weight leaves the slant. */
const PICKED_FACE_VALUES: Readonly<Record<string, readonly string[]>> = {
  fontStyle: ['fontWeight', 'italic', 'fontStyle'],
  fontWeight: ['fontWeight', 'fontStyle']
}

/** Whether a face's bound style or weight sets `field`, which may be another than it binds. */
export function boundFacePicks(bound: VariableBindings, field: string): boolean {
  return Object.entries(PICKED_FACE_VALUES).some(
    ([binding, values]) => Boolean(bound[binding]) && values.includes(field)
  )
}

/** No font has a longer name; a longer text is not one, and would go to every layer bound to it. */
const MAX_FONT_NAME = 128

/** The name a string variable gives a family or a style, or undefined when it gives none. */
export function variableFontName(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined
  const name = value.trim()
  return name.length > MAX_FONT_NAME ? undefined : name || undefined
}

/** The face a style's name stands for, by the name itself where no weight picks it. */
function faceNamed(name: string): Omit<FaceValues, 'fontFamily'> {
  const { weight, italic } = parseFontStyle(name)
  return { fontWeight: weight, italic, fontStyle: name }
}

/** What the bound style or weight makes of `face`, or nothing when it is that face already. */
function boundStyleChanges(
  graph: SceneGraph,
  nodeId: string,
  bound: VariableBindings,
  face: FaceValues
): Partial<FaceValues> {
  if (bound.fontWeight) {
    const weight = graph.resolveNumberVariableForNode(nodeId, bound.fontWeight)
    if (weight === undefined || !Number.isFinite(weight) || weight === face.fontWeight) return {}
    // The name goes with the weight it named.
    return { fontWeight: weight, fontStyle: null }
  }
  if (!bound.fontStyle) return {}
  const name = variableFontName(graph.resolveVariableForNode(nodeId, bound.fontStyle))
  if (!name) return {}
  const current = face.fontStyle ?? standardStyleName(face.fontWeight, face.italic)
  // A face the text holds under that name keeps the weight its font gave it.
  return styleSpelling(name) === styleSpelling(current) ? {} : faceNamed(name)
}

/**
 * The changes that put a text in the face its bindings resolve to where `nodeId` sits. Only the
 * document's fields change here; whatever draws, measures, or exports the text then loads the
 * face it names, as for any other text. A family that changes on its own keeps the weight and
 * slant, and a name such as "Book", which the other family may not have, gives way to them.
 */
export function boundFaceChanges(
  graph: SceneGraph,
  nodeId: string,
  bound: VariableBindings,
  face: FaceValues
): Partial<FaceValues> {
  const style = boundStyleChanges(graph, nodeId, bound, face)
  const family = bound.fontFamily
    ? variableFontName(graph.resolveVariableForNode(nodeId, bound.fontFamily))
    : undefined
  if (!family || family === face.fontFamily) return style
  const { fontStyle } = face
  const keepsName = Boolean(bound.fontStyle) || (fontStyle !== null && namesWeight(fontStyle))
  return { fontFamily: family, fontStyle: keepsName ? fontStyle : null, ...style }
}

/** The face characters with `style` over the text draw in. */
export function rangeFace(node: FaceValues, style: CharacterStyleOverride): FaceValues {
  return {
    fontFamily: style.fontFamily ?? node.fontFamily,
    fontWeight: style.fontWeight ?? node.fontWeight,
    italic: style.italic ?? node.italic,
    fontStyle: rangeFontStyle(node, style)
  }
}

/**
 * `style`, a range's, with the face its bindings resolve to. A bound range holds its family and
 * its weight itself even where they are the text's, so the text's own face can change under it.
 */
export function withBoundFace(
  graph: SceneGraph,
  node: FaceValues & { id: string },
  bound: VariableBindings,
  style: CharacterStyleOverride
): CharacterStyleOverride {
  if (!FACE_BINDING_FIELDS.some((field) => bound[field])) return style
  const face = rangeFace(node, style)
  const changes = boundFaceChanges(graph, node.id, bound, face)
  const held: Partial<FaceValues> = {}
  if (bound.fontFamily && style.fontFamily === undefined) held.fontFamily = face.fontFamily
  if ((bound.fontStyle || bound.fontWeight) && style.fontWeight === undefined)
    Object.assign(held, pick(face, ['fontWeight', 'italic', 'fontStyle']))
  if (isEmptyObject(changes) && isEmptyObject(held)) return style
  // Setting a family hides the text's name of its face, which the range keeps where it still holds.
  return { ...style, fontStyle: face.fontStyle, ...held, ...changes }
}
