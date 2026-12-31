import type { ShapedText } from '@open-pencil/fig/node-change'
import type { SceneGraph, SceneNode, Stroke } from '@open-pencil/scene-graph'
import { lineStrokeEnds } from '@open-pencil/scene-graph/arrow-caps'
import { getAxisAlignedWorldBounds, getWorldMatrix } from '@open-pencil/scene-graph/coordinate'
import { nodeCornerRadii } from '@open-pencil/scene-graph/corners'
import type { VisualBounds } from '@open-pencil/scene-graph/geometry'
import { paintOrder } from '@open-pencil/scene-graph/layout'
import { clippedChildren } from '@open-pencil/scene-graph/masks'
import Matrix from '@open-pencil/scene-graph/matrix'
import { isLayerContainer } from '@open-pencil/scene-graph/node-defaults'
import type { Rect } from '@open-pencil/scene-graph/primitives'

import { absoluteRenderBounds } from '#core/geometry/render-bounds'
import { bool, color, float } from '#core/io/formats/roblox/file/values'
import type {
  PictureBook,
  PicturePart,
  PlacedPicture
} from '#core/io/formats/roblox/pictures/render'
import type { RobloxObject, RobloxTextMode } from '#core/io/formats/roblox/types'

import { nativeGrid } from './grid'
import { nativeList, type FlowChild } from './list'
import {
  castsWhatItHolds,
  cutsTurned,
  drawnBounds,
  fadesAsOne,
  hasNativeLook,
  hasNativeShape,
  hasWholeLayerEffect,
  holdsText,
  isDrawing,
  isPainted,
  paintedBounds,
  paintNeedsBackdrop,
  pictureRuns
} from './looks'
import type { ExportNotes } from './notes'
import { fadedGroup, holderFor, objectFor, pictureFor, pictureParts } from './objects'
import {
  blends,
  flatColor,
  NO_FILL,
  nativeCorners,
  nativeFill,
  nativeShadows,
  nativeStroke,
  plainStroke,
  shownPaints
} from './paint'
import {
  clipOf,
  cutByCorner,
  cutByEdge,
  placementOf,
  rectOf,
  sameRect,
  type Clip,
  type Placement
} from './place'
import type { Scenery } from './scenery'
import { SCROLLED_CLIP, scrollObject, scrollsUpright } from './scroll'
import { settle } from './settle'
import { cutGradient, slantedBox } from './slant'
import { isSliced, sliceProperties } from './slice'
import { nativeText } from './text'

export interface ConvertContext {
  graph: SceneGraph
  book: PictureBook
  notes: ExportNotes
  textMode: RobloxTextMode
  shape: (node: SceneNode) => ShapedText | null
  /** What of the screen is one picture behind the rest; null where each part is its own. */
  scenery: Scenery | null
  /** Lets the app draw a frame between two pictures. */
  pause: () => Promise<void>
}

/** What holds a layer, as the layer's own objects need to know it. */
interface Holder {
  clips: readonly Clip[]
  /** How opaque all that holds the layer is, where each layer fades by itself. */
  opacity: number
}

async function picture(
  { book, notes, pause }: ConvertContext,
  node: SceneNode,
  part: PicturePart,
  blended = false
): Promise<PlacedPicture | null> {
  await pause()
  const placed = blended ? book.drawBlended(node, part) : book.draw(node, part)
  if (placed?.shrunk) notes.add('picture-shrunk', node)
  if (placed && blended) notes.add('blend-as-picture', node)
  return placed
}

/** Whether what a layer draws as a whole mixes with what is behind it. */
function needsBackdrop(node: SceneNode): boolean {
  return blends(node) || (!isLayerContainer(node) && paintNeedsBackdrop(node))
}

async function wholePicture(
  context: ConvertContext,
  node: SceneNode,
  { opacity }: Holder,
  blended = false
): Promise<RobloxObject[]> {
  const placed = await picture(context, node, { kind: 'whole' }, blended)
  if (!placed) return []
  if (isLayerContainer(node) && holdsText(context.graph, node))
    context.notes.add('look-as-picture', node)
  return [pictureFor(node, placed, opacity)]
}

/** Whether what holds a layer cuts it in a way Roblox's own clipping would not. */
function cutOddly(
  clips: readonly Clip[],
  bounds: VisualBounds | null,
  { rotation }: Pick<Placement, 'rotation'>,
  radii: readonly number[]
): boolean {
  return (
    bounds !== null &&
    clips.some(
      (clip) =>
        cutByCorner(clip, bounds, radii) ||
        // Roblox clips upright boxes by upright boxes alone.
        ((!clip.upright || rotation !== 0) && cutByEdge(clip, bounds))
    )
  )
}

/** Whether a box looks the same mirrored, so only its place counts. */
function sameMirrored(node: SceneNode): boolean {
  const [topLeft, topRight, bottomRight, bottomLeft] = nodeCornerRadii(node)
  return (
    shownPaints(node.fills).every(({ type }) => type === 'SOLID') &&
    node.effects.every((effect) => !effect.visible) &&
    topLeft === topRight &&
    bottomLeft === bottomRight
  )
}

/** Where a layer's own look can be a Roblox object, or null when it has to be a picture. */
function nativePlace(
  { graph }: ConvertContext,
  node: SceneNode,
  clips: readonly Clip[]
): Placement | null {
  const place = placementOf(graph, node)
  if (!place || (place.mirrored && !sameMirrored(node)) || !hasNativeLook(node)) return null
  const radii = place.rotation === 0 && !place.mirrored ? nodeCornerRadii(node) : [0, 0, 0, 0]
  return cutOddly(clips, paintedBounds(graph, node), place, radii) ? null : place
}

/** A layer's fill, corners, stroke, and shadows on a Roblox box. */
function nativeLook(node: SceneNode, opacity: number, stroke: Stroke | null) {
  const fill = nativeFill(node, opacity) ?? NO_FILL
  return {
    properties: { ...fill.properties },
    modifiers: [
      ...nativeCorners(node),
      ...fill.modifiers,
      ...(stroke ? [nativeStroke(node, stroke, opacity)] : []),
      ...(nativeShadows(node, opacity) ?? [])
    ]
  }
}

const strokeOf = (node: SceneNode): Stroke | null => {
  const stroke = plainStroke(node)
  return stroke === 'none' ? null : stroke
}

const QUARTER = 90
const NEARLY_STRAIGHT = 0.001

/** A line as the thin box it fills: upright when it runs along or down, turned otherwise. */
function lineBox(graph: SceneGraph, node: SceneNode, weight: number) {
  const world = getWorldMatrix(node, graph)
  const { start, end } = lineStrokeEnds(node.width, node.height, weight, 'NONE')
  const from = Matrix.mapPoint(world, start)
  const to = Matrix.mapPoint(world, end)
  const length = Math.hypot(to.x - from.x, to.y - from.y)
  const degrees = (Math.atan2(to.y - from.y, to.x - from.x) * 180) / Math.PI
  const turns = Math.round(degrees / QUARTER)
  const upright = Math.abs(degrees - turns * QUARTER) < NEARLY_STRAIGHT
  const [width, height] = upright && turns % 2 !== 0 ? [weight, length] : [length, weight]
  return {
    box: {
      x: (from.x + to.x - width) / 2,
      y: (from.y + to.y - height) / 2,
      width,
      height
    },
    rotation: upright ? 0 : degrees
  }
}

async function lineLayer(
  context: ConvertContext,
  node: SceneNode,
  holder: Holder
): Promise<RobloxObject[]> {
  const { graph } = context
  const stroke = strokeOf(node)
  const plain =
    stroke?.type === 'SOLID' &&
    placementOf(graph, node) &&
    (stroke.cap ?? node.strokeCap) === 'NONE' &&
    node.effects.every((effect) => !effect.visible)
  const line = plain ? lineBox(graph, node, stroke.weight) : null
  if (!stroke || !line || cutOddly(holder.clips, drawnBounds(graph, node), line, [0, 0, 0, 0]))
    return wholePicture(context, node, holder)
  const opacity = stroke.color.a * stroke.opacity * node.opacity * holder.opacity
  return [
    objectFor(node, {
      className: 'Frame',
      role: 'box',
      ...line,
      properties: {
        BackgroundColor3: color(stroke.color),
        BackgroundTransparency: float(1 - opacity)
      }
    })
  ]
}

/** A shape that is no upright box: a cut one where Roblox can cut it, a picture elsewhere. */
async function slantedLayer(
  context: ConvertContext,
  node: SceneNode,
  holder: Holder
): Promise<RobloxObject[]> {
  const { graph } = context
  const cut = slantedBox(graph, node)
  const paint = flatColor(shownPaints(node.fills))
  if (!cut || !paint || cutOddly(holder.clips, drawnBounds(graph, node), cut, [0, 0, 0, 0]))
    return wholePicture(context, node, holder)
  const opacity = paint.a * node.opacity * holder.opacity
  const modifiers = cutGradient(cut, opacity)
  return [
    objectFor(node, {
      className: 'Frame',
      role: 'box',
      box: cut.box,
      rotation: cut.rotation,
      properties: {
        BackgroundColor3: color(paint),
        // The gradient holds how see-through the shape is, where there is one.
        BackgroundTransparency: float(modifiers.length > 0 ? 0 : 1 - opacity)
      },
      modifiers
    })
  ]
}

async function shapeLayer(
  context: ConvertContext,
  node: SceneNode,
  holder: Holder
): Promise<RobloxObject[]> {
  if (node.type === 'LINE') return lineLayer(context, node, holder)
  const own = placementOf(context.graph, node)
  if (own && isSliced(node, own)) {
    const placed = await picture(context, node, { kind: 'whole' })
    if (!placed) return []
    const object = pictureFor(node, placed, holder.opacity)
    Object.assign(object.properties, sliceProperties(node, own, placed))
    return [object]
  }
  const place = hasNativeShape(node) ? nativePlace(context, node, holder.clips) : null
  if (!place) return slantedLayer(context, node, holder)
  const asOne = node.opacity < 1 && fadesAsOne(context.graph, node)
  const opacity = holder.opacity * node.opacity
  const object = objectFor(node, {
    className: 'Frame',
    role: 'box',
    box: place.box,
    rotation: place.rotation,
    ...nativeLook(node, asOne ? 1 : opacity, strokeOf(node))
  })
  return asOne ? faded(context, node, [object], opacity) : [object]
}

/** `objects` as one fading group round what the layer draws. */
function faded(
  { graph }: ConvertContext,
  node: SceneNode,
  objects: RobloxObject[],
  opacity: number
): RobloxObject[] {
  const bounds = absoluteRenderBounds(graph, node)
  return bounds && objects.length > 0
    ? [fadedGroup(node, rectOf(bounds), objects, opacity)]
    : objects
}

async function textLayer(
  context: ConvertContext,
  node: SceneNode,
  holder: Holder
): Promise<RobloxObject[]> {
  const { graph, notes, shape, textMode } = context
  if (!node.text.trim()) return []
  if (textMode === 'pictures') return wholePicture(context, node, holder)
  const place = placementOf(graph, node)
  const cut = !place || cutOddly(holder.clips, drawnBounds(graph, node), place, [0, 0, 0, 0])
  const made =
    cut || place.mirrored
      ? 'text-as-picture'
      : nativeText(node, shape, holder.opacity * node.opacity)
  if (typeof made === 'string' || !place) {
    notes.add(typeof made === 'string' ? made : 'text-as-picture', node)
    return wholePicture(context, node, holder)
  }
  notes.usesFonts(node, made.fonts)
  const world = getWorldMatrix(node, graph)
  return made.labels.map(({ box, anchor, properties, modifiers, facts }) => {
    const middle = Matrix.mapPoint(world, {
      x: box.x + box.width / 2,
      y: box.y + box.height / 2
    })
    return objectFor(node, {
      className: 'TextLabel',
      role: 'text',
      box: {
        x: middle.x - box.width / 2,
        y: middle.y - box.height / 2,
        width: box.width,
        height: box.height
      },
      rotation: place.rotation,
      anchor,
      properties,
      modifiers,
      text: facts
    })
  })
}

/** A container's own look where its box cannot have it: objects behind what it holds. */
interface ContainerLook {
  /** Put behind the box itself, as Roblox would clip it inside. */
  before: RobloxObject[]
  back: RobloxObject[]
}

/** The screen's scenery as the screen's own picture, or as pictures behind all it holds. */
async function sceneryLook(
  context: ConvertContext,
  { screen, without, named }: Scenery,
  object: RobloxObject
): Promise<ContainerLook> {
  await context.pause()
  const tiles = context.book.drawScenery(without)
  if (tiles.length > 0) for (const layer of named) context.notes.add('in-background', layer)
  if (tiles.some(({ shrunk }) => shrunk)) context.notes.add('picture-shrunk', screen)
  if (tiles.length === 1 && sameRect(tiles[0].box, object.box)) {
    Object.assign(object, pictureParts(tiles[0], 1))
    return { before: [], back: [] }
  }
  const before = tiles.map((tile) => ({ ...pictureFor(screen, tile, 1), name: tile.picture.name }))
  return { before, back: [] }
}

async function containerLook(
  context: ConvertContext,
  node: SceneNode,
  object: RobloxObject,
  { clips, opacity }: Holder
): Promise<ContainerLook> {
  const look: ContainerLook = { before: [], back: [] }
  if (context.scenery?.screen === node) return sceneryLook(context, context.scenery, object)
  if (!isPainted(node) || context.scenery?.looks.has(node.id)) return look
  const blended = paintNeedsBackdrop(node)
  const at = placementOf(context.graph, node)
  const sliced = isSliced(node, at)
  const place = blended || sliced ? null : nativePlace(context, node, clips)
  if (!place) {
    const placed = await picture(context, node, { kind: 'own' }, blended)
    if (!placed) return look
    const shown = pictureFor(node, placed, opacity)
    if (at && sliced) Object.assign(shown.properties, sliceProperties(node, at, placed))
    // A scrolling frame shows no picture of its own.
    if (node.scrollDirection === 'NONE' && sameRect(placed.box, object.box)) {
      const { className, box, picture: image, properties } = shown
      Object.assign(object, { className, box, picture: image, properties })
    } else look.before.push(shown)
    return look
  }
  const own = nativeLook(node, opacity, strokeOf(node))
  // Roblox turns what a box holds with it, so a turned box holds nothing and lies at the back.
  if (place.rotation === 0) Object.assign(object, own)
  else
    look.back.push(
      objectFor(node, {
        className: 'Frame',
        role: 'box',
        box: place.box,
        rotation: place.rotation,
        ...own
      })
    )
  return look
}

/** What a container holds, what is masked or clipped as pictures, in the order it paints. */
async function childObjects(
  context: ConvertContext,
  node: SceneNode,
  holder: Holder,
  takes: (child: SceneNode) => boolean
): Promise<{ objects: RobloxObject[]; flow: FlowChild[] | null }> {
  const { graph } = context
  const order = paintOrder(node)
  // What is clipped goes with the layer it is clipped to, as they are one picture.
  const bases = new Map(
    [...(clippedChildren(graph, order)?.over ?? [])].flatMap(([base, over]) =>
      over.map((id) => [id, graph.getNode(base)] as const)
    )
  )
  const children = order
    .flatMap((id) => graph.getNode(id) ?? [])
    .filter((child) => takes(bases.get(child.id) ?? child))
  const runs = pictureRuns(graph, children)
  const objects: RobloxObject[] = []
  const flow: FlowChild[] = []
  let next = 0
  const convert = async (until: number) => {
    for (; next < until; next++) {
      const child = children[next]
      const made = await layerObjects(context, child, holder)
      for (const object of made) objects.push(object)
      if (made.length === 1) flow.push({ node: child, object: made[0] })
    }
  }
  for (const run of runs) {
    await convert(run.start)
    const together = children.slice(run.start, run.end)
    next = run.end
    if (together.every(({ id }) => context.scenery?.whole.has(id))) continue
    const ids = together.map(({ id }) => id)
    const first = children[run.start]
    const placed = run.clips
      ? await picture(context, first, { kind: 'clipped', ids }, needsBackdrop(first))
      : await picture(context, node, { kind: 'children', ids })
    if (!placed) continue
    objects.push(pictureFor(first, placed, holder.opacity))
    if (together.some((layer) => holdsText(graph, layer)))
      context.notes.add('look-as-picture', node)
  }
  await convert(children.length)
  const turns = new Map(node.childIds.map((id, index) => [id, index]))
  flow.sort((a, b) => (turns.get(a.node.id) ?? 0) - (turns.get(b.node.id) ?? 0))
  return { objects, flow: runs.length > 0 ? null : flow }
}

/** The frame and the frames round it, any of which may hide what scrolls into it later. */
function framesRound(graph: SceneGraph, node: SceneNode): SceneNode[] {
  const holder = node.parentId ? graph.getNode(node.parentId) : undefined
  return holder && holder.type !== 'CANVAS' ? [node, ...framesRound(graph, holder)] : [node]
}

/** What a container holds, in it or, for what stays while the rest scrolls, over it. */
async function heldObjects(context: ConvertContext, node: SceneNode, holder: Holder) {
  const { graph, book } = context
  if (!scrollsUpright(graph, node)) {
    const held = await childObjects(context, node, holder, () => true)
    return { ...held, over: [] }
  }
  const stays = ({ scrollBehavior }: SceneNode) => scrollBehavior === 'FIXED'
  const held = await book.withoutClips(framesRound(graph, node), () =>
    childObjects(
      context,
      node,
      { clips: [SCROLLED_CLIP], opacity: holder.opacity },
      (child) => !stays(child)
    )
  )
  const { objects: over } = await childObjects(context, node, holder, stays)
  return { ...held, over }
}

/** Gives what `object` holds its turns, and lets Roblox line it up where its list or grid can do what the layer's does. */
function arrange(node: SceneNode, box: Rect, object: RobloxObject, flow: FlowChild[] | null): void {
  object.children.forEach((child, index) => {
    child.order = index + 1
  })
  if (!flow) return
  const count = object.children.length
  const list = nativeList(node, box, flow, count)
  const grid = list ? null : nativeGrid(node, box, flow, count)
  const made = list ?? grid?.list
  if (!made) return
  object.list = { ...made, ...(object.list?.canvas && { canvas: object.list.canvas }) }
  const inTurn = grid?.flow ?? flow.map((child) => child.object)
  inTurn.forEach((child, index) => {
    child.order = index + 1
  })
}

/** Whether the layer's own look is in the picture behind, so that nothing is left of it. */
function isScenery({ scenery }: ConvertContext, node: SceneNode): boolean {
  return scenery !== null && scenery.looks.has(node.id) && node !== scenery.screen
}

async function containerLayer(
  context: ConvertContext,
  node: SceneNode,
  holder: Holder
): Promise<RobloxObject[]> {
  const { graph } = context
  const clip = clipOf(graph, node)
  const scrolls = scrollsUpright(graph, node)
  if (!scrolls && (isDrawing(graph, node) || cutsTurned(graph, node)))
    return wholePicture(context, node, holder)
  const opacity = holder.opacity * node.opacity
  const asOne = opacity < 1 && fadesAsOne(graph, node)
  const inside: Holder = {
    clips: clip ? [...holder.clips, clip] : holder.clips,
    opacity: asOne ? 1 : opacity
  }

  const place = placementOf(graph, node)
  const box = place?.box ?? getAxisAlignedWorldBounds(node, graph)
  const object = holderFor(node, box)
  const look = await containerLook(context, node, object, {
    clips: holder.clips,
    opacity: inside.opacity
  })
  const { objects, flow, over } = await heldObjects(context, node, inside)
  if (box.width <= 0 || box.height <= 0) {
    const all = [...look.before, ...look.back, ...objects]
    return asOne ? faded(context, node, all, opacity) : all
  }

  object.children = [...look.back, ...objects]
  if (object.children.length === 0 && isScenery(context, node)) return look.before
  if (clip?.upright) object.properties.ClipsDescendants = bool(true)
  const room = scrolls ? scrollObject(graph, node, object) : box
  arrange(node, room, object, place?.rotation === 0 ? flow : null)
  const all = [...look.before, object, ...over]
  return asOne ? faded(context, node, all, opacity) : all
}

/** A layer and what it holds as Roblox objects, the first at the back; none for one not shown. */
export async function layerObjects(
  context: ConvertContext,
  node: SceneNode,
  holder: Holder
): Promise<RobloxObject[]> {
  return settle(context.graph, node, await plainObjects(context, node, holder))
}

/** What a layer becomes by its look alone. */
async function plainObjects(
  context: ConvertContext,
  node: SceneNode,
  holder: Holder
): Promise<RobloxObject[]> {
  const { graph, notes, scenery } = context
  if (!node.visible) {
    notes.add('hidden-left-out', node)
    return []
  }
  if (scenery?.whole.has(node.id)) return []
  if (node.type === 'SLICE' || node.opacity <= 0) return []
  const container = isLayerContainer(node)
  const drawn = absoluteRenderBounds(graph, node)
  if (!drawn && (!container || drawnBounds(graph, node))) return []

  if (needsBackdrop(node)) return wholePicture(context, node, holder, true)
  if (hasWholeLayerEffect(node) || castsWhatItHolds(node))
    return wholePicture(context, node, holder)
  if (node.type === 'TEXT') return textLayer(context, node, holder)
  return container ? containerLayer(context, node, holder) : shapeLayer(context, node, holder)
}
