import type { SceneNode } from '@open-pencil/scene-graph'
import type { GroupFitOptions } from '@open-pencil/scene-graph/group-bounds'
import {
  createSharedStyle,
  localStyleNodes,
  orderSharedStyles
} from '@open-pencil/scene-graph/shared-styles'

import { applyLayerChanges } from '#core/figma-api/accessors/utils'
import { graphOf } from '#core/figma-api/graph'
import type { FigmaNodeProxy } from '#core/figma-api/proxy'

import {
  FigmaEffectStyle,
  FigmaGridStyle,
  FigmaPaintStyle,
  FigmaTextStyle,
  STYLE_TYPES,
  type FigmaBaseStyle,
  type FigmaStyleType,
  type StyleHost
} from './handles'

/** What the style methods need from `figma`. */
interface StyleOwner {
  readonly groupFitOptions: GroupFitOptions
  wrapNode(id: string): FigmaNodeProxy
}

interface StyleClasses {
  PAINT: FigmaPaintStyle
  TEXT: FigmaTextStyle
  EFFECT: FigmaEffectStyle
  GRID: FigmaGridStyle
}

const CLASSES = {
  PAINT: FigmaPaintStyle,
  TEXT: FigmaTextStyle,
  EFFECT: FigmaEffectStyle,
  GRID: FigmaGridStyle
}

/** Each API's style handles by ID, so a style reads back as the same object, as in Figma. */
const handlesByOwner = new WeakMap<StyleOwner, Map<string, FigmaBaseStyle>>()

function handles(owner: StyleOwner): Map<string, FigmaBaseStyle> {
  let found = handlesByOwner.get(owner)
  if (!found) {
    found = new Map()
    handlesByOwner.set(owner, found)
  }
  return found
}

function host(owner: StyleOwner): StyleHost {
  return {
    graph: graphOf(owner),
    wrapNode: (id) => owner.wrapNode(id),
    updateLayer: (node, changes, inInstance) =>
      applyLayerChanges(graphOf(owner), node.id, changes, owner.groupFitOptions, !inInstance),
    forgetStyle: (id) => handles(owner).delete(id)
  }
}

function handle<T extends FigmaStyleType>(owner: StyleOwner, type: T, id: string): StyleClasses[T] {
  const cache = handles(owner)
  const found = cache.get(id)
  if (found?.type === type) return found as StyleClasses[T]
  const made = new CLASSES[type](host(owner), id) as StyleClasses[T]
  cache.set(id, made)
  return made
}

function typeOf(node: SceneNode): FigmaStyleType | null {
  const entry = Object.entries(STYLE_TYPES).find(([, type]) => type === node.sharedStyleType)
  return entry ? (entry[0] as FigmaStyleType) : null
}

/** A new style of `type`, empty and unnamed, kept on the document's internal page as Figma's. */
function createStyle<T extends FigmaStyleType>(owner: StyleOwner, type: T): StyleClasses[T] {
  const style = createSharedStyle(graphOf(owner), STYLE_TYPES[type])
  return handle(owner, type, style.source.id ?? style.id)
}

/** The document's own styles of `type`, in the order its list shows them, as Figma returns them. */
function localStyles<T extends FigmaStyleType>(owner: StyleOwner, type: T): StyleClasses[T][] {
  return localStyleNodes(graphOf(owner), STYLE_TYPES[type]).map((node) =>
    handle(owner, type, node.source.id ?? node.id)
  )
}

/** Lists the style `target` right after `reference`, or first of its type for null, as in Figma. */
function moveStyleAfter(
  owner: StyleOwner,
  type: FigmaStyleType,
  target: FigmaBaseStyle,
  reference: FigmaBaseStyle | null
): void {
  const graph = graphOf(owner)
  const method = `moveLocal${NAMES[type]}StyleAfter`
  const styles = localStyleNodes(graph, STYLE_TYPES[type])
  const listed = (style: FigmaBaseStyle) => {
    const node = styles.find((candidate) => candidate.source.id === style.id)
    if (!node) throw new Error(`in ${method}: The style with id "${style.id}" is not a local style`)
    return node
  }
  const moved = listed(target)
  const others = styles.filter((node) => node !== moved)
  const place = reference === null ? 0 : others.indexOf(listed(reference)) + 1
  if (reference !== null && place === 0) return
  orderSharedStyles(graph, others.toSpliced(place, 0, moved))
}

function styleById(owner: StyleOwner, id: unknown): FigmaBaseStyle | null {
  if (typeof id !== 'string' || !id) return null
  for (const node of graphOf(owner).getAllNodes()) {
    const type = typeOf(node)
    if (type && node.source.id === id) return handle(owner, type, id)
  }
  return null
}

/**
 * Figma's style members of `figma`, which `FigmaAPI` extends; installed at runtime below, this
 * class only declares their types.
 */
export abstract class FigmaStyleMethods {
  declare createPaintStyle: () => FigmaPaintStyle
  declare createTextStyle: () => FigmaTextStyle
  declare createEffectStyle: () => FigmaEffectStyle
  declare createGridStyle: () => FigmaGridStyle
  declare getLocalPaintStyles: () => FigmaPaintStyle[]
  declare getLocalTextStyles: () => FigmaTextStyle[]
  declare getLocalEffectStyles: () => FigmaEffectStyle[]
  declare getLocalGridStyles: () => FigmaGridStyle[]
  declare getLocalPaintStylesAsync: () => Promise<FigmaPaintStyle[]>
  declare getLocalTextStylesAsync: () => Promise<FigmaTextStyle[]>
  declare getLocalEffectStylesAsync: () => Promise<FigmaEffectStyle[]>
  declare getLocalGridStylesAsync: () => Promise<FigmaGridStyle[]>
  declare moveLocalPaintStyleAfter: (
    targetNode: FigmaPaintStyle,
    reference: FigmaPaintStyle | null
  ) => void
  declare moveLocalTextStyleAfter: (
    targetNode: FigmaTextStyle,
    reference: FigmaTextStyle | null
  ) => void
  declare moveLocalEffectStyleAfter: (
    targetNode: FigmaEffectStyle,
    reference: FigmaEffectStyle | null
  ) => void
  declare moveLocalGridStyleAfter: (
    targetNode: FigmaGridStyle,
    reference: FigmaGridStyle | null
  ) => void
  declare getStyleById: (id: string) => FigmaBaseStyle | null
  declare getStyleByIdAsync: (id: string) => Promise<FigmaBaseStyle | null>
}

const NAMES = { PAINT: 'Paint', TEXT: 'Text', EFFECT: 'Effect', GRID: 'Grid' } as const

function installStyleMethods(prototype: object): void {
  const methods: PropertyDescriptorMap = {
    getStyleById: {
      value(this: StyleOwner, id: unknown) {
        return styleById(this, id)
      }
    },
    getStyleByIdAsync: {
      value(this: StyleOwner, id: unknown) {
        return Promise.resolve(styleById(this, id))
      }
    }
  }
  for (const [type, name] of Object.entries(NAMES) as Array<[FigmaStyleType, string]>) {
    methods[`create${name}Style`] = {
      value(this: StyleOwner) {
        return createStyle(this, type)
      }
    }
    methods[`getLocal${name}Styles`] = {
      value(this: StyleOwner) {
        return localStyles(this, type)
      }
    }
    methods[`moveLocal${name}StyleAfter`] = {
      value(this: StyleOwner, target: FigmaBaseStyle, reference: FigmaBaseStyle | null) {
        moveStyleAfter(this, type, target, reference)
      }
    }
    methods[`getLocal${name}StylesAsync`] = {
      value(this: StyleOwner) {
        return Promise.resolve(localStyles(this, type))
      }
    }
  }
  Object.defineProperties(prototype, methods)
}

installStyleMethods(FigmaStyleMethods.prototype)
