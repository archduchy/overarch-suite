import { mapValues } from 'es-toolkit/object'
import { isEqual } from 'es-toolkit/predicate'
import * as v from 'valibot'

import {
  TEXT_BINDABLE_FIELDS,
  type ColorProfile,
  type LayoutGrid,
  type SceneNode,
  type TextLength
} from '@open-pencil/scene-graph'
import { parseColor, colorToHex, tryParseColor } from '@open-pencil/scene-graph/color'
import { AUTO_LAYOUT_GRID_COUNT } from '@open-pencil/scene-graph/layout'
import { isLibraryStyle, sharedStyleNodes } from '@open-pencil/scene-graph/shared-styles'

import { DEFAULT_SHADOW_COLOR } from '#core/constants'
import type { FigmaAPI } from '#core/figma-api'
import type { FigmaEffect } from '#core/figma-api/effects'
import type { FigmaFontNameInput } from '#core/figma-api/fonts/names'
import { graphOf } from '#core/figma-api/graph'
import { gridInput, keepKnown } from '#core/figma-api/layer-properties'
import type { FigmaNodeProxy } from '#core/figma-api/proxy'
import {
  FigmaEffectStyle,
  FigmaGridStyle,
  FigmaPaintStyle,
  FigmaTextStyle,
  STYLE_TYPES,
  TEXT_STYLE_PROPERTIES,
  type FigmaBaseStyle
} from '#core/figma-api/styles/handles'
import {
  defineTool,
  gridSchema,
  layoutFontSize,
  layoutLength,
  layoutSpacing,
  NodeNotFoundError,
  requireNode,
  toolFailure
} from '#core/tools/schema'

const KINDS = ['color', 'text', 'effect', 'grid'] as const
type StyleKind = (typeof KINDS)[number]

const TYPES = { color: 'PAINT', text: 'TEXT', effect: 'EFFECT', grid: 'GRID' } as const

const effectSchema = v.strictObject({
  type: v.picklist(['DROP_SHADOW', 'INNER_SHADOW', 'LAYER_BLUR', 'BACKGROUND_BLUR']),
  color: v.optional(v.pipe(v.string(), v.description('Shadow color (hex, alpha allowed)'))),
  x: v.optional(layoutSpacing('Shadow X offset'), 0),
  y: v.optional(layoutSpacing('Shadow Y offset'), 4),
  radius: v.optional(layoutLength('Blur radius'), 4),
  spread: v.optional(layoutSpacing('Shadow spread'), 0)
})

const textSchema = v.strictObject({
  family: v.optional(v.string()),
  style: v.optional(v.pipe(v.string(), v.description('Font style such as "Bold"'))),
  size: v.optional(layoutFontSize('Font size')),
  line_height: v.optional(
    v.pipe(v.union([v.number(), v.string()]), v.description('Pixels, "150%" or "auto"'))
  ),
  letter_spacing: v.optional(
    v.pipe(v.union([v.number(), v.string()]), v.description('Pixels or "-2%"'))
  ),
  case: v.optional(v.picklist(['ORIGINAL', 'UPPER', 'LOWER', 'TITLE'])),
  decoration: v.optional(v.picklist(['NONE', 'UNDERLINE', 'STRIKETHROUGH'])),
  paragraph_spacing: v.optional(layoutLength('Paragraph spacing'))
})

type Grid = v.InferOutput<typeof gridSchema>

/** A layout grid as a call writes it: cells, or columns or rows that stretch to fit or are aligned. */
function toLayoutGrid(grid: Grid, profile: ColorProfile): LayoutGrid {
  const color = grid.color === undefined ? undefined : tryParseColor(grid.color, profile)
  if (color === null) throw new Error(`"${grid.color}" is not a color; use hex such as #FF00001A`)
  const look = { visible: grid.hidden !== true, ...(color && { color }) }
  if (grid.pattern === 'GRID') return { pattern: 'GRID', sectionSize: grid.size ?? 10, ...look }
  const lines = { pattern: grid.pattern, gutterSize: grid.gutter, offset: grid.margin, ...look }
  if (!grid.align) return { ...lines, alignment: 'STRETCH', count: grid.count ?? 5 }
  if (grid.size === undefined)
    throw new Error(`${grid.pattern} with align need a size, as they do not stretch`)
  return {
    ...lines,
    alignment: grid.align,
    sectionSize: grid.size,
    count: grid.count ?? AUTO_LAYOUT_GRID_COUNT
  }
}

/** All the layout grids a call writes over `current`; one written back as read stays as it is. */
export function toLayoutGrids(
  grids: readonly Grid[],
  current: readonly LayoutGrid[],
  profile: ColorProfile
): LayoutGrid[] {
  return keepKnown(
    grids.map((grid) => toLayoutGrid(grid, profile)),
    current,
    gridInput
  )
}

/** What gives a style its look: a layer to take it from, or the values of its type. */
const valueInputs = {
  from: v.optional(
    v.pipe(
      v.string(),
      v.description('ID of a layer to take the look from, its variable bindings included')
    )
  ),
  color: v.optional(v.pipe(v.string(), v.description('color style: hex, alpha allowed'))),
  text: v.optional(v.pipe(textSchema, v.description('text style: the fields to set'))),
  effects: v.optional(v.pipe(v.array(effectSchema), v.description('effect style: all effects'))),
  grids: v.optional(v.pipe(v.array(gridSchema), v.description('grid style: all layout grids')))
}

type StyleValues = v.InferOutput<v.StrictObjectSchema<typeof valueInputs, undefined>>

const VALUE_OF_KIND = { color: 'color', text: 'text', effect: 'effects', grid: 'grids' } as const

function kindOf(style: FigmaBaseStyle): StyleKind {
  return KINDS.find((kind) => TYPES[kind] === style.type) ?? 'color'
}

/** A length as text writes it: pixels, or a percentage of the font size. */
function textLength(name: string, value: number | string) {
  if (typeof value === 'number') return { unit: 'PIXELS', value } as const
  const percent = /^(-?\d+(?:\.\d+)?)%$/.exec(value.trim())
  if (percent) return { unit: 'PERCENT', value: Number(percent[1]) } as const
  const pixels = /^(-?\d+(?:\.\d+)?)(?:px)?$/.exec(value.trim())
  if (pixels) return { unit: 'PIXELS', value: Number(pixels[1]) } as const
  throw new Error(`${name} "${value}" is not a number of pixels or a percentage such as "150%"`)
}

function writeText(style: FigmaTextStyle, text: v.InferOutput<typeof textSchema>): void {
  if (text.family !== undefined || text.style !== undefined) style.fontName = faceOf(style, text)
  if (text.size !== undefined) style.fontSize = text.size
  if (text.line_height !== undefined) {
    style.lineHeight =
      text.line_height === 'auto' ? { unit: 'AUTO' } : textLength('line_height', text.line_height)
  }
  if (text.letter_spacing !== undefined)
    style.letterSpacing = textLength('letter_spacing', text.letter_spacing)
  if (text.case !== undefined) style.textCase = text.case
  if (text.decoration !== undefined) style.textDecoration = text.decoration
  if (text.paragraph_spacing !== undefined) style.paragraphSpacing = text.paragraph_spacing
}

function faceOf(
  style: FigmaTextStyle | null,
  text: { family?: string; style?: string }
): FigmaFontNameInput & { family: string; style: string } {
  return {
    family: text.family ?? style?.fontName.family ?? 'Inter',
    style: text.style ?? style?.fontName.style ?? 'Regular'
  }
}

function toEffect(figma: FigmaAPI, effect: v.InferOutput<typeof effectSchema>): FigmaEffect {
  if (effect.type === 'LAYER_BLUR' || effect.type === 'BACKGROUND_BLUR')
    return { type: effect.type, radius: effect.radius, visible: true, blurType: 'NORMAL' }
  return {
    type: effect.type,
    color: effect.color
      ? parseColor(effect.color, graphOf(figma).documentColorSpace)
      : { ...DEFAULT_SHADOW_COLOR },
    offset: { x: effect.x, y: effect.y },
    radius: effect.radius,
    spread: effect.spread,
    visible: true,
    blendMode: 'NORMAL'
  }
}

/** Gives `style` a text's look and bindings, which must be one look throughout. */
function takeText(figma: FigmaAPI, style: FigmaTextStyle, layer: FigmaNodeProxy): void {
  const node = graphOf(figma).getNode(layer.id)
  if (node?.type !== 'TEXT') throw new Error(`"${layer.name}" is not a text layer`)
  for (const field of TEXT_STYLE_PROPERTIES) {
    const value = layer[field]
    if (typeof value === 'symbol')
      throw new Error(`"${layer.name}" mixes several ${field} values; a text style holds one`)
    // A text with no decoration reads null for how one is drawn.
    if (value !== null && !isEqual(value, style[field])) Reflect.set(style, field, value)
  }
  for (const field of TEXT_BINDABLE_FIELDS) {
    const id = node.boundVariables[field]
    if (id || Object.hasOwn(style.boundVariables, field))
      style.setBoundVariable(field, id ? { id } : null)
  }
}

/** Writes the values a call gives, which must be those of the style's type. */
function writeValues(figma: FigmaAPI, style: FigmaBaseStyle, values: StyleValues): void {
  const kind = kindOf(style)
  for (const [other, field] of Object.entries(VALUE_OF_KIND)) {
    if (other !== kind && values[field] !== undefined)
      throw new Error(`A ${kind} style takes ${VALUE_OF_KIND[kind]} or from, not ${field}`)
  }
  const layer = values.from === undefined ? null : requireNode(figma, values.from)
  if (style instanceof FigmaPaintStyle) {
    if (layer) {
      const fills = layer.fills
      if (typeof fills === 'symbol') throw new Error(`"${layer.name}" mixes several fills`)
      style.paints = fills.length > 0 ? fills : layer.strokes
    }
    if (values.color !== undefined) {
      const color = parseColor(values.color, graphOf(figma).documentColorSpace)
      style.paints = [{ type: 'SOLID', color }]
    }
  } else if (style instanceof FigmaTextStyle) {
    if (layer) takeText(figma, style, layer)
    if (values.text) writeText(style, values.text)
  } else if (style instanceof FigmaEffectStyle) {
    if (layer) style.effects = layer.effects
    if (values.effects) style.effects = values.effects.map((effect) => toEffect(figma, effect))
  } else if (style instanceof FigmaGridStyle) {
    if (layer) style.layoutGrids = layer.layoutGrids
    if (values.grids)
      style.layoutGrids = toLayoutGrids(
        values.grids,
        style.layoutGrids,
        graphOf(figma).documentColorSpace
      )
  }
}

function fontsOf(
  figma: FigmaAPI,
  style: FigmaTextStyle | null,
  { text, from }: StyleValues
): FigmaFontNameInput[] {
  const fonts: FigmaFontNameInput[] = []
  const source = from === undefined ? undefined : figma.getNodeById(from)
  if (source?.type === 'TEXT' && typeof source.fontName !== 'symbol') fonts.push(source.fontName)
  if (text) fonts.push(faceOf(source || !style ? null : style, text))
  if (text && style) fonts.push(style.fontName)
  return fonts
}

/** The style an agent names by its ID or its whole name; `kind` settles a name two types share. */
function findStyle(figma: FigmaAPI, ref: string, kind?: StyleKind): FigmaBaseStyle {
  const byId = figma.getStyleById(ref)
  if (byId) return byId
  const nodes = KINDS.filter((candidate) => !kind || candidate === kind).flatMap((candidate) =>
    sharedStyleNodes(graphOf(figma), STYLE_TYPES[TYPES[candidate]])
  )
  const named = nodes.filter((node) => node.name === ref)
  const id = named.at(0)?.source.id
  const style = id ? figma.getStyleById(id) : null
  if (!style) throw new Error(`No ${kind ?? ''} style "${ref}"; list_styles names those there are`)
  if (named.length > 1) throw new Error(`Several styles are named "${ref}"; use the style's ID`)
  return style
}

function requireLocal(figma: FigmaAPI, style: FigmaBaseStyle): void {
  const node = graphOf(figma).getSharedStyleNode(style.id, STYLE_TYPES[style.type])
  if (node && isLibraryStyle(node))
    throw new Error(`"${style.name}" belongs to a library and is edited in it`)
}

/** A length as the tools take it. */
function written({ value, unit }: TextLength): number | string {
  return unit === 'PIXELS' ? value : `${value}%`
}

/** A style's look in a few words or fields, enough to choose one by. */
function summary(node: SceneNode): unknown {
  if (node.sharedStyleType === 'FILL') {
    return node.fills.map((fill) => {
      if (fill.type !== 'SOLID') return fill.type
      return fill.opacity < 1
        ? `${colorToHex(fill.color)} ${Math.round(fill.opacity * 100)}%`
        : colorToHex(fill.color)
    })
  }
  if (node.sharedStyleType === 'TEXT') {
    return {
      font: `${node.fontFamily} ${node.fontStyle ?? node.fontWeight}`,
      size: node.fontSize,
      line_height: node.lineHeight ? written(node.lineHeight) : undefined,
      letter_spacing: node.letterSpacing.value === 0 ? undefined : written(node.letterSpacing)
    }
  }
  if (node.sharedStyleType === 'EFFECT') {
    return node.effects.map((effect) =>
      effect.type === 'DROP_SHADOW' || effect.type === 'INNER_SHADOW'
        ? `${effect.type} ${effect.offset.x} ${effect.offset.y} ${effect.radius} ${effect.spread} ${colorToHex(effect.color)}`
        : effect.type
    )
  }
  return node.layoutGrids.map(gridInput)
}

export const listStyles = defineTool({
  name: 'list_styles',
  description:
    'List the document’s shared styles by type, in their list order, with their look: color ' +
    '(fills and strokes), text, effect and grid styles. "/" in a name makes folders. Check it ' +
    'before designing, and use apply_style rather than repeating raw values.',
  execution: { kind: 'sync', mutation: 'none' },
  input: v.strictObject({
    type: v.optional(v.picklist(KINDS)),
    query: v.optional(v.pipe(v.string(), v.description('Only names containing this')))
  }),
  execute: (figma, { type, query }) => {
    const wanted = query?.toLowerCase()
    const styles = mapValues(TYPES, (api, kind) =>
      type && type !== kind
        ? []
        : sharedStyleNodes(graphOf(figma), STYLE_TYPES[api])
            .filter((node) => !wanted || node.name.toLowerCase().includes(wanted))
            .map((node) => ({
              id: node.source.id,
              name: node.name,
              value: summary(node),
              description: node.symbolDescription || undefined,
              library: isLibraryStyle(node) || undefined
            }))
    )
    return Object.fromEntries(Object.entries(styles).filter(([, list]) => list.length > 0))
  }
})

/** Gives each layer the style, or takes the style of that use off it for null. */
function applyTo(
  figma: FigmaAPI,
  ids: readonly string[],
  use: 'fill' | 'stroke' | 'text' | 'effect' | 'grid',
  styleId: string
): void {
  // Every layer is found before any changes.
  const nodes = ids.map((id) => {
    const node = figma.getNodeById(id)
    if (!node) throw new NodeNotFoundError(id)
    return node
  })
  for (const node of nodes) {
    if (use === 'fill') node.fillStyleId = styleId
    else if (use === 'stroke') node.strokeStyleId = styleId
    else if (use === 'text') node.textStyleId = styleId
    else if (use === 'effect') node.effectStyleId = styleId
    else node.gridStyleId = styleId
  }
}

/** A name with something in it; it is trimmed where it is written, as JSON Schema cannot say that. */
const styleNameSchema = v.pipe(v.string(), v.regex(/\S/, 'A style needs a name'))
const layerIdsSchema = v.pipe(v.array(v.string()), v.minLength(1), v.description('Layer IDs'))

export const createStyle = defineTool({
  name: 'create_style',
  description:
    'Create a shared style, from a layer’s look or from values, and optionally apply it to ' +
    'layers. Name folders with "/", such as "Brand/Primary".',
  execution: { kind: 'sync', mutation: 'document' },
  input: v.strictObject({
    type: v.picklist(KINDS),
    name: styleNameSchema,
    description: v.optional(v.string()),
    ...valueInputs,
    apply_to: v.optional(layerIdsSchema)
  }),
  fonts: (figma, args) => fontsOf(figma, null, args),
  execute: (figma, { type, name, description, apply_to, ...values }) => {
    if (values.from === undefined && values[VALUE_OF_KIND[type]] === undefined)
      return { error: `A ${type} style needs from or ${VALUE_OF_KIND[type]}` }
    let style: FigmaBaseStyle | null = null
    try {
      style = {
        color: () => figma.createPaintStyle(),
        text: () => figma.createTextStyle(),
        effect: () => figma.createEffectStyle(),
        grid: () => figma.createGridStyle()
      }[type]()
      style.name = name.trim()
      if (description) style.description = description
      writeValues(figma, style, values)
      if (apply_to) applyTo(figma, apply_to, type === 'color' ? 'fill' : type, style.id)
      return { id: style.id, name: style.name }
    } catch (error) {
      style?.remove()
      return toolFailure(error)
    }
  }
})

export const editStyle = defineTool({
  name: 'edit_style',
  description:
    'Rename, describe, reorder or restyle a shared style. Everything that uses it takes the ' +
    'new look, instances included.',
  execution: { kind: 'sync', mutation: 'document' },
  input: v.strictObject({
    style: v.pipe(v.string(), v.description('Style ID or whole name')),
    name: v.optional(styleNameSchema),
    description: v.optional(v.string()),
    ...valueInputs,
    after: v.optional(
      v.pipe(
        v.nullable(v.string()),
        v.description('List it after this style of its type, or first for null')
      )
    )
  }),
  fonts: (figma, { style: ref, ...values }) => {
    const style = figma.getStyleById(ref) ?? styleNamed(figma, ref)
    return fontsOf(figma, style instanceof FigmaTextStyle ? style : null, values)
  },
  execute: (figma, { style: ref, name, description, after, ...values }) => {
    try {
      const style = findStyle(figma, ref)
      requireLocal(figma, style)
      const place = after ? findStyle(figma, after, kindOf(style)) : null
      writeValues(figma, style, values)
      if (after !== undefined) moveAfter(figma, style, place)
      if (name !== undefined) style.name = name.trim()
      if (description !== undefined) style.description = description
      return { id: style.id, name: style.name, consumers: style.consumers.length }
    } catch (error) {
      return toolFailure(error)
    }
  }
})

function styleNamed(figma: FigmaAPI, name: string): FigmaBaseStyle | null {
  try {
    return findStyle(figma, name)
  } catch {
    return null
  }
}

function moveAfter(figma: FigmaAPI, style: FigmaBaseStyle, place: FigmaBaseStyle | null): void {
  if (style instanceof FigmaPaintStyle)
    figma.moveLocalPaintStyleAfter(style, place instanceof FigmaPaintStyle ? place : null)
  else if (style instanceof FigmaTextStyle)
    figma.moveLocalTextStyleAfter(style, place instanceof FigmaTextStyle ? place : null)
  else if (style instanceof FigmaEffectStyle)
    figma.moveLocalEffectStyleAfter(style, place instanceof FigmaEffectStyle ? place : null)
  else if (style instanceof FigmaGridStyle)
    figma.moveLocalGridStyleAfter(style, place instanceof FigmaGridStyle ? place : null)
}

export const applyStyle = defineTool({
  name: 'apply_style',
  description:
    'Apply a shared style to layers, or detach theirs with style null, which keeps their look.',
  execution: { kind: 'sync', mutation: 'document' },
  input: v.strictObject({
    ids: layerIdsSchema,
    use: v.pipe(
      v.picklist(['fill', 'stroke', 'text', 'effect', 'grid']),
      v.description('What the style gives; a color style gives a fill or a stroke')
    ),
    style: v.pipe(v.nullable(v.string()), v.description('Style ID or whole name; null detaches'))
  }),
  execute: (figma, { ids, use, style: ref }) => {
    try {
      const kind = use === 'fill' || use === 'stroke' ? 'color' : use
      const style = ref === null ? null : findStyle(figma, ref, kind)
      if (style && kindOf(style) !== kind)
        return { error: `"${style.name}" is a ${kindOf(style)} style, not a ${kind} one` }
      applyTo(figma, ids, use, style?.id ?? '')
      return { ids, use, style: style?.name ?? null }
    } catch (error) {
      return toolFailure(error)
    }
  }
})

export const deleteStyles = defineTool({
  name: 'delete_styles',
  description: 'Delete shared styles. Layers that use them keep their look and are detached.',
  execution: { kind: 'sync', mutation: 'document' },
  input: v.strictObject({
    styles: v.pipe(v.array(v.string()), v.minLength(1), v.description('Style IDs or whole names'))
  }),
  execute: (figma, { styles }) => {
    try {
      const found = styles.map((ref) => findStyle(figma, ref))
      for (const style of found) requireLocal(figma, style)
      const names = found.map((style) => style.name)
      for (const style of new Set(found)) style.remove()
      return { deleted: names }
    } catch (error) {
      return toolFailure(error)
    }
  }
})
