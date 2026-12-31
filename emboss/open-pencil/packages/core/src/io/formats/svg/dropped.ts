import type { Element } from '@xmldom/xmldom'

import { parseCSSURLReferences, parseFragmentReference } from '@open-pencil/scene-graph/css'

import { blurDeviation, filterElement, filterOf, filterPrimitives } from '#core/icons/svg/blur'
import { inlineStyles, isElement } from '#core/icons/svg/presentation'

import { parseSVGDocument } from './document'

/** Elements an import draws nothing for, and why. */
const UNDRAWN: ReadonlyMap<string, string> = new Map([
  ['image', 'a picture is not imported; fill a rectangle with set_image_fill'],
  ['foreignObject', 'HTML inside an SVG is not imported'],
  ['textPath', 'text on a path is not imported; use place_text_on_path'],
  ['switch', 'every branch is drawn, not only the first that applies'],
  ['animate', 'animation is not imported'],
  ['animateTransform', 'animation is not imported'],
  ['animateMotion', 'animation is not imported'],
  ['set', 'animation is not imported'],
  ['script', 'scripts never run']
])

/** Drawn only through a reference, so what lies inside counts once something refers to it. */
const REFERENCED_ONLY = new Set(['defs', 'symbol'])
/** Read by the element that refers to them, or not at all. */
const NEVER_DRAWN = new Set([
  'clipPath',
  'mask',
  'filter',
  'marker',
  'pattern',
  'linearGradient',
  'radialGradient',
  'style',
  'title',
  'desc',
  'metadata'
])

const MOST_NAMED = 40

const nameOf = (element: Element) => element.localName || element.tagName

function label(element: Element): string {
  const id = element.getAttribute('id')
  return id ? `<${nameOf(element)} id="${id}">` : `<${nameOf(element)}>`
}

/** What one element sets that its layer does not show. */
function lossesOf(element: Element, elementsById: ReadonlyMap<string, Element>): string[] {
  const styles = inlineStyles(element)
  const value = (name: string) => (styles.get(name) ?? element.getAttribute(name) ?? '').trim()
  const set = (name: string, plain: string) => ![plain, ''].includes(value(name).toLowerCase())
  const lost: string[] = []
  const filter = filterOf(element)
  if (filter && blurDeviation(filter, elementsById) === null) {
    const target = filterElement(filter, elementsById)
    const steps = target && filterPrimitives(target).map(nameOf)
    lost.push(
      steps
        ? `filter (${steps.join(', ')}); only a plain blur is kept, as a layer blur`
        : `filter ${filter}`
    )
  }
  if (set('mask', 'none')) lost.push('mask')
  if (set('mix-blend-mode', 'normal')) lost.push(`mix-blend-mode ${value('mix-blend-mode')}`)
  if (set('stroke-dasharray', 'none')) lost.push('stroke-dasharray, so the line is solid')
  if (['marker', 'marker-start', 'marker-mid', 'marker-end'].some((name) => set(name, 'none')))
    lost.push('line markers')
  for (const paint of ['fill', 'stroke']) {
    const [id] = parseCSSURLReferences(value(paint))
    const target = id ? elementsById.get(id) : null
    if (target && nameOf(target) === 'pattern') lost.push(`${paint} pattern "${id}"`)
  }
  return lost
}

/**
 * What an SVG draws that its import leaves out or draws otherwise, one line each; empty for nothing.
 */
export function svgImportLosses(markup: string): string[] {
  const root = parseSVGDocument(markup)?.documentElement
  if (!root) return []
  const elements = Array.from(root.getElementsByTagName('*'))
  const elementsById = new Map(
    elements.flatMap((element) => {
      const id = element.getAttribute('id')
      return id ? [[id, element] as const] : []
    })
  )
  const used = new Set(
    elements
      .filter((element) => nameOf(element) === 'use')
      .map((use) =>
        parseFragmentReference(use.getAttribute('href') ?? use.getAttribute('xlink:href'))
      )
  )
  const counts = new Map<string, number>()
  const visit = (element: Element, shown: boolean) => {
    const name = nameOf(element)
    if (NEVER_DRAWN.has(name)) return
    const isShown =
      used.has(element.getAttribute('id') ?? '') || (shown && !REFERENCED_ONLY.has(name))
    if (isShown) {
      const reason = UNDRAWN.get(name)
      const lines = [
        ...(reason ? [`${label(element)}: ${reason}`] : []),
        ...lossesOf(element, elementsById).map((loss) => `${label(element)}: ${loss}`)
      ]
      for (const line of lines) counts.set(line, (counts.get(line) ?? 0) + 1)
    }
    for (const child of Array.from(element.childNodes)) if (isElement(child)) visit(child, isShown)
  }
  visit(root, true)
  const lines = [...counts].map(([line, count]) => (count > 1 ? `${line} (${count} times)` : line))
  return lines.length > MOST_NAMED
    ? [...lines.slice(0, MOST_NAMED), `and ${lines.length - MOST_NAMED} more`]
    : lines
}
