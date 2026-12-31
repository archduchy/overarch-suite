import type { Element } from '@xmldom/xmldom'

import { dimension, parseCSSURLReferences } from '@open-pencil/scene-graph/css'

import { inlineStyles, isElement } from './presentation'

/** The `filter` an element sets, as an attribute or a style, or null for none. */
export function filterOf(element: Element): string | null {
  const value = (inlineStyles(element).get('filter') ?? element.getAttribute('filter') ?? '').trim()
  return value === '' || value.toLowerCase() === 'none' ? null : value
}

/** The `<filter>` a `filter` value names, when the artwork has it. */
export function filterElement(
  value: string,
  elementsById: ReadonlyMap<string, Element>
): Element | null {
  const [id] = parseCSSURLReferences(value)
  const target = id ? elementsById.get(id) : null
  return target && (target.localName || target.tagName) === 'filter' ? target : null
}

/** The primitives of a `<filter>`, by name. */
export function filterPrimitives(filter: Element): Element[] {
  return Array.from(filter.childNodes).filter(isElement)
}

const nameOf = (element: Element) => element.localName || element.tagName

/**
 * What Figma and OpenPencil write around a layer blur in their own SVG: an empty backdrop and
 * the layer drawn over it, which change nothing.
 */
function drawsNothingNew(primitive: Element): boolean {
  if (nameOf(primitive) === 'feFlood') return Number(primitive.getAttribute('flood-opacity')) === 0
  if (nameOf(primitive) !== 'feBlend') return false
  const mode = primitive.getAttribute('mode') ?? 'normal'
  return mode === 'normal' && primitive.getAttribute('in') === 'SourceGraphic'
}

function gaussianDeviation(filter: Element): number | null {
  // Its deviation would be a share of each layer's own box.
  if (filter.getAttribute('primitiveUnits') === 'objectBoundingBox') return null
  const primitives = filterPrimitives(filter)
  const blurs = primitives.filter((primitive) => nameOf(primitive) === 'feGaussianBlur')
  if (blurs.length !== 1 || primitives.at(-1) !== blurs[0]) return null
  if (!primitives.every((primitive) => primitive === blurs[0] || drawsNothingNew(primitive)))
    return null
  const [blur] = blurs
  // The blurred outline alone, a shadow's shape rather than the layer's.
  if (blur.getAttribute('in') === 'SourceAlpha') return null
  const deviations = (blur.getAttribute('stdDeviation') ?? '0')
    .trim()
    .split(/[\s,]+/)
    .map(Number)
  const [x, y = x] = deviations
  // A layer blur blurs both ways alike.
  return Number.isFinite(x) && x >= 0 && x === y ? x : null
}

/**
 * The standard deviation, in the element's own units, of a filter that only blurs what the
 * element draws, which a layer blur does as well; null for any other filter. The filter's region
 * is not kept: a layer blur is never cut off at it.
 */
export function blurDeviation(
  value: string,
  elementsById: ReadonlyMap<string, Element>
): number | null {
  const written = /^blur\(\s*([^()]*)\)$/i.exec(value)?.[1].trim()
  if (written !== undefined) {
    const length = dimension(written === '' ? '0' : written)
    return length && (length.unit === '' || length.unit === 'px') && length.number >= 0
      ? length.number
      : null
  }
  const filter = filterElement(value, elementsById)
  return filter && gaussianDeviation(filter)
}
