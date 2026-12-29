import { isEqual } from 'es-toolkit'

import type { Effect, Fill, SceneGraph, SceneNode, Stroke } from '@open-pencil/scene-graph'
import type { AnimatedLayer } from '@open-pencil/scene-graph/motion'
import type { Color } from '@open-pencil/scene-graph/primitives'

import type { LayerMotion } from '#core/canvas/renderer/types'

/** The layers that hold others, which match one another whatever their type. */
const CONTAINERS: ReadonlySet<SceneNode['type']> = new Set([
  'FRAME',
  'GROUP',
  'COMPONENT',
  'COMPONENT_SET',
  'INSTANCE',
  'SECTION'
])
/** The layers whose look is their box, corners and paints, which all turn into another's. */
const BOXES: ReadonlySet<SceneNode['type']> = new Set([...CONTAINERS, 'RECTANGLE', 'ELLIPSE'])

/** A layer both screens have, by name and place in the hierarchy, as Smart animate matches them. */
export interface LayerMatch {
  from: SceneNode
  to: SceneNode
  /** Whether the layer turns from one into the other; otherwise the two cross-fade on the way. */
  morphs: boolean
}

export interface LayerMatches {
  pairs: LayerMatch[]
  /** The topmost layers only one screen has, which fade. */
  leaving: SceneNode[]
  entering: SceneNode[]
}

const STYLE_FIELDS = [
  'fontSize',
  'fontFamily',
  'fontWeight',
  'italic',
  'letterSpacing',
  'lineHeight',
  'textAlignHorizontal',
  'width'
] as const satisfies readonly (keyof SceneNode)[]

function morphs(from: SceneNode, to: SceneNode): boolean {
  if (CONTAINERS.has(from.type)) return CONTAINERS.has(to.type)
  if (from.type !== to.type) return false
  if (BOXES.has(from.type)) return isEqual(from.arcData, to.arcData)
  if (from.type === 'TEXT')
    return (
      from.text === to.text &&
      isEqual(from.styleRuns, to.styleRuns) &&
      STYLE_FIELDS.every((field) => isEqual(from[field], to[field]))
    )
  return (
    from.width === to.width &&
    from.height === to.height &&
    isEqual(from.vectorNetwork, to.vectorNetwork) &&
    from.pointCount === to.pointCount
  )
}

/** A screen, and the graph it is in: one with its instances changed is in its own. */
interface MatchedScreen {
  graph: SceneGraph
  root: SceneNode
}

/** Pairs the layers two screens share: the same names under layers already paired, in order. */
export function matchLayers(from: MatchedScreen, to: MatchedScreen): LayerMatches {
  const matches: LayerMatches = { pairs: [], leaving: [], entering: [] }
  const visit = (a: SceneNode, b: SceneNode): void => {
    matches.pairs.push({ from: a, to: b, morphs: morphs(a, b) })
    const byName = new Map<string, SceneNode[]>()
    for (const child of from.graph.getChildren(a.id)) {
      if (!child.visible) continue
      const named = byName.get(child.name)
      if (named) named.push(child)
      else byName.set(child.name, [child])
    }
    for (const child of to.graph.getChildren(b.id)) {
      if (!child.visible) continue
      const same = byName.get(child.name)
      const at =
        same?.findIndex((other) => CONTAINERS.has(other.type) === CONTAINERS.has(child.type)) ?? -1
      if (same && at >= 0) visit(same.splice(at, 1)[0], child)
      else matches.entering.push(child)
    }
    for (const rest of byName.values()) for (const node of rest) matches.leaving.push(node)
  }
  visit(from.root, to.root)
  return matches
}

const lerp = (from: number, to: number, position: number) => from + (to - from) * position
const clamp01 = (value: number) => Math.min(1, Math.max(0, value))

function lerpColor(from: Color, to: Color, position: number): Color {
  const p = clamp01(position)
  return {
    r: lerp(from.r, to.r, p),
    g: lerp(from.g, to.g, p),
    b: lerp(from.b, to.b, p),
    a: lerp(from.a, to.a, p)
  }
}

const faded = <P extends Fill>(paints: readonly P[], by: number): P[] =>
  paints.map((paint) => ({ ...paint, opacity: paint.opacity * by }))

/**
 * One layer's fills turning into another's: solid ones in the same places change colour, and any
 * others come on over the ones they replace.
 */
function lerpFills(from: Fill[], to: Fill[], position: number): Fill[] {
  if (from === to || isEqual(from, to)) return to
  const p = clamp01(position)
  const solid =
    from.length === to.length &&
    from.every((paint, index) => {
      const other = to[index]
      return paint.type === 'SOLID' && other.type === 'SOLID' && paint.visible === other.visible
    })
  if (!solid) return [...faded(from, to.length > 0 ? 1 : 1 - p), ...faded(to, p)]
  return to.map((paint, index) => ({
    ...paint,
    color: lerpColor(from[index].color, paint.color, p),
    opacity: lerp(from[index].opacity, paint.opacity, p)
  }))
}

function lerpStrokes(from: Stroke[], to: Stroke[], position: number): Stroke[] {
  if (from === to || isEqual(from, to)) return to
  const p = clamp01(position)
  const alike =
    from.length === to.length &&
    from.every((stroke, index) => stroke.type === 'SOLID' && to[index].type === 'SOLID')
  if (!alike) return [...faded(from, 1 - p), ...faded(to, p)]
  return to.map((stroke, index) => ({
    ...stroke,
    color: lerpColor(from[index].color, stroke.color, p),
    opacity: lerp(from[index].opacity, stroke.opacity, p),
    weight: Math.max(0, lerp(from[index].weight, stroke.weight, position))
  }))
}

function lerpEffects(from: Effect[], to: Effect[], position: number): Effect[] {
  if (from === to || isEqual(from, to)) return to
  const alike =
    from.length === to.length && from.every((effect, index) => effect.type === to[index].type)
  if (!alike) return position < 0.5 ? from : to
  return to.map((effect, index) => {
    const start = from[index]
    return {
      ...effect,
      color: lerpColor(start.color, effect.color, position),
      radius: Math.max(0, lerp(start.radius, effect.radius, position)),
      spread: lerp(start.spread, effect.spread, position),
      offset: {
        x: lerp(start.offset.x, effect.offset.x, position),
        y: lerp(start.offset.y, effect.offset.y, position)
      }
    }
  })
}

/** An angle on the shorter way round to another. */
function lerpAngle(from: number, to: number, position: number): number {
  const turn = ((((to - from) % 360) + 540) % 360) - 180
  return to - turn * (1 - position)
}

const CORNERS = [
  'topLeftRadius',
  'topRightRadius',
  'bottomRightRadius',
  'bottomLeftRadius'
] as const
const corner = (node: SceneNode, name: (typeof CORNERS)[number]) =>
  node.independentCorners ? node[name] : node.cornerRadius

function lerpCorners(from: SceneNode, to: SceneNode, position: number): Partial<SceneNode> {
  const at = (a: number, b: number) => Math.max(0, lerp(a, b, position))
  if (!from.independentCorners && !to.independentCorners)
    return { cornerRadius: at(from.cornerRadius, to.cornerRadius) }
  const fields: Partial<SceneNode> = { independentCorners: true }
  for (const name of CORNERS) fields[name] = at(corner(from, name), corner(to, name))
  return fields
}

const AT_REST = { x: 0, y: 0, rotation: 0, scaleX: 1, scaleY: 1 }

interface Box {
  x: number
  y: number
  width: number
  height: number
}

/** Where a layer is between two places: `root` layers keep to the screen's corner. */
function boxBetween({ from, to }: LayerMatch, position: number, root: boolean): Box {
  const width = Math.max(0, lerp(from.width, to.width, position))
  const height = Math.max(0, lerp(from.height, to.height, position))
  if (root) return { x: to.x, y: to.y, width, height }
  return { x: lerp(from.x, to.x, position), y: lerp(from.y, to.y, position), width, height }
}

/** A layer that keeps its content, such as other text, scaled into `box` about its centre. */
function scaledInto(node: SceneNode, box: Box, rotation: number): AnimatedLayer {
  const scale = (size: number, own: number) => (own > 0 ? Math.max(0.001, size / own) : 1)
  return {
    fields: {
      x: box.x + (box.width - node.width) / 2,
      y: box.y + (box.height - node.height) / 2,
      rotation
    },
    transform: {
      ...AT_REST,
      scaleX: scale(box.width, node.width),
      scaleY: scale(box.height, node.height)
    }
  }
}

/** How a screen is drawn at a moment of a smart animation. */
export interface AnimatedScreen {
  motion: Map<string, AnimatedLayer>
  layers: Map<string, LayerMotion>
}

/**
 * Both screens of a smart animation with its easing at `position`: the one gone to holds the
 * layers they share, on their way from the first, and the one left is drawn over it with only
 * what fades out, or is null when nothing does.
 */
export function smartAnimate(
  matches: LayerMatches,
  position: number
): { from: AnimatedScreen | null; to: AnimatedScreen } {
  const p = clamp01(position)
  const from: AnimatedScreen = { motion: new Map(), layers: new Map() }
  const to: AnimatedScreen = { motion: new Map(), layers: new Map() }
  let fades = matches.leaving.length > 0
  matches.pairs.forEach((match, index) => {
    const root = index === 0
    const a = match.from
    const b = match.to
    const box = boxBetween(match, position, root)
    const rotation = root ? b.rotation : lerpAngle(a.rotation, b.rotation, position)
    const opacity = clamp01(lerp(a.opacity, b.opacity, position))
    if (!match.morphs) {
      fades = true
      from.motion.set(a.id, scaledInto(a, box, rotation))
      from.layers.set(a.id, { x: 0, y: 0, opacity: 1 - p })
      to.motion.set(b.id, scaledInto(b, box, rotation))
      to.layers.set(b.id, { x: 0, y: 0, opacity: p })
      return
    }
    const place = BOXES.has(b.type) ? box : { x: box.x, y: box.y }
    const fields = { ...place, rotation, opacity }
    to.motion.set(b.id, {
      transform: AT_REST,
      fields: {
        ...fields,
        ...lerpCorners(a, b, position),
        fills: lerpFills(a.fills, b.fills, position),
        strokes: lerpStrokes(a.strokes, b.strokes, position),
        effects: lerpEffects(a.effects, b.effects, position)
      }
    })
    // The layer itself is drawn once, on the screen gone to: here it only holds what fades out.
    if (!CONTAINERS.has(a.type)) from.layers.set(a.id, { x: 0, y: 0, opacity: 0 })
    else {
      const at = root ? { x: a.x, y: a.y } : {}
      const emptied = { fills: [], strokes: [], effects: [] }
      from.motion.set(a.id, { transform: AT_REST, fields: { ...fields, ...at, ...emptied } })
    }
  })
  for (const { id } of matches.leaving) from.layers.set(id, { x: 0, y: 0, opacity: 1 - p })
  for (const { id } of matches.entering) to.layers.set(id, { x: 0, y: 0, opacity: p })
  return { from: fades ? from : null, to }
}
