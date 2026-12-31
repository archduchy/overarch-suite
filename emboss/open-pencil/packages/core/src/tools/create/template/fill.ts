import { tryParseColor } from '@open-pencil/scene-graph/color'

import type { FigmaAPI, FigmaInstanceNode, FigmaNodeProxy } from '#core/figma-api'
import { graphOf } from '#core/figma-api/graph'
import { pictureFillOf } from '#core/pixels/placement'
import { imageTarget } from '#core/tools/image-target'
import { ToolRefusedError } from '#core/tools/schema'

import type { CellValue, Table } from './table'

/** `{column}` in a text, or a layer's whole name; `{column?}` only shows or hides its layer. */
const PLACEHOLDER = /\{([^{}?\r\n]+)\}/g
const LAYER_NAME = /^\{([^{}?]+)(\?)?\}$/

const FALSE_WORDS: ReadonlySet<string> = new Set(['', '0', 'false', 'no'])

const keyOf = (name: string) => name.trim().toLowerCase()
const textOf = (value: CellValue) => (value === null ? '' : String(value))
const isTrue = (value: CellValue) => !FALSE_WORDS.has(keyOf(textOf(value)))

/** One row of a table, asked by column name, which remembers what a template used of it. */
export class TemplateRow {
  readonly #cells: ReadonlyMap<string, CellValue>
  readonly #used: Set<string>
  readonly #missing: Set<string>

  constructor(table: Table, row: number, used: Set<string>, missing: Set<string>) {
    const cells = table.rows[row]
    this.#cells = new Map(table.columns.map((name, index) => [keyOf(name), cells[index]]))
    this.#used = used
    this.#missing = missing
  }

  /** What the column holds, or undefined when the table has no such column. */
  value(name: string): CellValue | undefined {
    const key = keyOf(name)
    const value = this.#cells.get(key)
    if (value === undefined) this.#missing.add(name.trim())
    else this.#used.add(key)
    return value
  }

  has(name: string): boolean {
    return this.#cells.has(keyOf(name))
  }
}

export const columnsLeft = (table: Table, used: ReadonlySet<string>): string[] =>
  table.columns.filter((name) => !used.has(keyOf(name)))

/** Puts the row's values in place of `{column}` in a text, each in the style of its placeholder. */
function fillText(node: FigmaNodeProxy, row: TemplateRow): boolean {
  const places = [...node.characters.matchAll(PLACEHOLDER)]
  // From the end, so the places before stay where they are.
  for (const place of places.toReversed()) {
    const value = row.value(place[1])
    if (value === undefined) continue
    const text = textOf(value)
    const inside = place.index + 1
    node.insertCharacters(inside, text, 'BEFORE')
    node.deleteCharacters(inside + text.length, place.index + text.length + place[0].length)
    node.deleteCharacters(place.index, inside)
  }
  return places.length > 0
}

type Fits = (node: FigmaNodeProxy) => boolean

/** The layers a value names: the one with that ID, or every fitting one with that name. */
function layersNamed(figma: FigmaAPI, value: string, fits: Fits): FigmaNodeProxy[] {
  const byId = figma.getNodeById(value)
  if (byId && fits(byId)) return [byId]
  const key = keyOf(value)
  return figma.root.findAll((node) => keyOf(node.name) === key && fits(node))
}

function onlyOne(found: FigmaNodeProxy[], value: string, what: string): FigmaNodeProxy {
  if (found.length === 1) return found[0]
  if (found.length === 0) throw new ToolRefusedError(`There is no ${what} "${value}"`)
  const ids = found.slice(0, 5).map(({ id }) => id)
  throw new ToolRefusedError(
    `${found.length} layers "${value}" are each a ${what}; use an ID: ${ids.join(', ')}`
  )
}

const componentNamed = (figma: FigmaAPI, value: string) =>
  onlyOne(
    layersNamed(figma, value, ({ type }) => type === 'COMPONENT'),
    value,
    'component'
  )

function swapTo(figma: FigmaAPI, node: FigmaNodeProxy, value: string): void {
  const own = node.mainComponent?.parent
  // A variant is named by the part of its name that tells it from its neighbours.
  const variants = own?.type === 'COMPONENT_SET' ? own.children : []
  const key = keyOf(value)
  const variant = variants.filter(
    ({ name }) => keyOf(name) === key || keyOf(name.split('=').at(-1) ?? '') === key
  )
  node.swapComponent(variant.length === 1 ? variant[0] : componentNamed(figma, value))
}

function paintWith(figma: FigmaAPI, node: FigmaNodeProxy, value: string): void {
  const graph = graphOf(figma)
  const pictureOf = ({ id }: FigmaNodeProxy) => {
    const layer = graph.getNode(id)
    return layer ? pictureFillOf(layer) : null
  }
  const color = tryParseColor(value, graph.documentColorSpace)
  const named = value.startsWith('#')
    ? []
    : layersNamed(figma, value, (layer) => pictureOf(layer) !== null)
  // Many short words read as a colour, such as "bed", so a layer with that name comes first.
  if (color && named.length === 0) {
    const { r, g, b, a } = color
    node.fills = [{ type: 'SOLID', color: { r, g, b }, opacity: a }]
    return
  }
  const hash = pictureOf(onlyOne(named, value, 'colour or layer with a picture'))?.hash
  const target = imageTarget(figma, node.id)
  if ('failed' in target) throw new ToolRefusedError(target.failed.error)
  const shown = pictureOf(node)?.fill.imageScaleMode
  // A crop belongs to the picture it was made for.
  const scaleMode = shown === undefined || shown === 'CROP' ? 'FILL' : shown
  node.fills = [{ type: 'IMAGE', imageHash: hash ?? null, scaleMode }]
}

function fillLayer(figma: FigmaAPI, node: FigmaNodeProxy, row: TemplateRow): void {
  if (node.type === 'TEXT' && fillText(node, row)) return
  const named = LAYER_NAME.exec(node.name)
  if (!named) return
  const value = row.value(named[1])
  if (value === undefined) return
  node.visible = named[2] ? isTrue(value) : textOf(value) !== ''
  if (named[2] || !node.visible) return
  if (node.type === 'TEXT') node.characters = textOf(value)
  else if (typeof value === 'boolean') node.visible = value
  else if (node.type === 'INSTANCE') swapTo(figma, node, textOf(value))
  else paintWith(figma, node, textOf(value))
}

/** Fills a layer, then what is inside it, which a swap may just have changed. */
function fillLayers(figma: FigmaAPI, node: FigmaNodeProxy, row: TemplateRow): void {
  fillLayer(figma, node, row)
  for (const child of node.children) fillLayers(figma, child, row)
}

const isInstance = (node: FigmaNodeProxy): node is FigmaInstanceNode => node.type === 'INSTANCE'

/** Sets the component properties that share a column's name. */
function fillProperties(figma: FigmaAPI, card: FigmaInstanceNode, row: TemplateRow): void {
  const values: Record<string, string | boolean> = {}
  for (const [name, property] of Object.entries(card.componentProperties)) {
    // Every property but a variant carries its ID behind a `#`.
    const label = property.type === 'VARIANT' ? name : name.replace(/#[^#]*$/, '')
    const value = row.has(label) ? row.value(label) : undefined
    if (value === undefined || value === null) continue
    if (property.type === 'BOOLEAN') values[name] = isTrue(value)
    else if (property.type === 'INSTANCE_SWAP')
      values[name] = componentNamed(figma, textOf(value)).id
    else values[name] = textOf(value)
  }
  if (Object.keys(values).length > 0) card.setProperties(values)
}

/** Fills one copy of a template from one row. */
export function fillCard(figma: FigmaAPI, card: FigmaNodeProxy, row: TemplateRow): void {
  if (isInstance(card)) fillProperties(figma, card, row)
  fillLayers(figma, card, row)
}
