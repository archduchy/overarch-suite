import { parseCSSURLs, splitCSSLayers } from '@open-pencil/scene-graph/css'

import type { DesignDocument, DesignElement, DesignNode } from '../types'
import { isCSSGradient } from './gradients'
import { elementLayerName } from './layer-name'

/** Something a page draws that its layers do not. */
export interface DroppedStyle {
  /** The name of the layer that lacks it. */
  layer: string
  /** The CSS that was left out, such as `clip-path: circle(20px)`. */
  css: string
  message: string
}

/** Properties the import does not read, whose computed value is `none` where a page leaves them. */
const UNREAD_PROPERTIES = ['filter', 'backdrop-filter', 'clip-path'] as const

const MAX_CSS_LENGTH = 80

function dropped(element: DesignElement, css: string, why: string): DroppedStyle {
  const layer = elementLayerName(element)
  const short = css.length > MAX_CSS_LENGTH ? `${css.slice(0, MAX_CSS_LENGTH - 1)}…` : css
  return { layer, css: short, message: `"${layer}": ${short} ${why}` }
}

function droppedBackgrounds(element: DesignElement): DroppedStyle[] {
  const style = element.computedStyle ?? {}
  const loaded = new Set((element.backgroundImages ?? []).map(({ url }) => url))
  return splitCSSLayers(style['background-image'] ?? '').flatMap((layer) => {
    const image = layer.trim()
    if (!image || image === 'none') return []
    const [url] = parseCSSURLs(image)
    // A data: URL holds a whole picture, which says nothing in a message.
    const shown = `background-image: ${url?.startsWith('data:') ? 'url(data:…)' : image}`
    if (url) return loaded.has(url) ? [] : [dropped(element, shown, 'could not be loaded')]
    return isCSSGradient(image) ? [] : [dropped(element, shown, 'has no paint like it')]
  })
}

function* elementsOf(nodes: readonly DesignNode[]): Generator<DesignElement> {
  for (const node of nodes) {
    if (node.type !== 'element' || node.computedStyle?.display === 'none') continue
    yield node
    // Inline SVG is drawn as artwork, which keeps what its shapes ask for.
    if (node.tagName.toLowerCase() !== 'svg') yield* elementsOf(node.children)
  }
}

/**
 * What a styled page shows that `designDocumentToLayers` makes nothing of, so an import can say
 * so: filters and clip paths, pictures that did not load, and gradients no paint draws.
 */
export function droppedStyles(document: DesignDocument): DroppedStyle[] {
  return [...elementsOf(document.children)].flatMap((element) => [
    ...UNREAD_PROPERTIES.flatMap((property) => {
      const value = element.computedStyle?.[property]
      return value && value !== 'none'
        ? [dropped(element, `${property}: ${value}`, 'is not imported')]
        : []
    }),
    ...droppedBackgrounds(element)
  ])
}
