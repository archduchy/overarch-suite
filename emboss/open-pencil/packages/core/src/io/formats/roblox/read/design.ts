import type { SceneNode } from '@open-pencil/scene-graph'
import type {
  RobloxObjectMark,
  RobloxPlace,
  RobloxUDim2
} from '@open-pencil/scene-graph/plugin-data'
import type { Rect } from '@open-pencil/scene-graph/primitives'

import { ROBLOX_ENUMS } from '#core/io/formats/roblox/file/enums'
import type { UDim, UDim2 } from '#core/io/formats/roblox/file/values'

import { arrangeGrid, arrangeList, type Arranged } from './arrange'
import { areaOf, placeIn, sizeIn, type ObjectPlace } from './layout'
import { LeftOut } from './notes'
import { childOf, isTextObject, numberOf, valueOf, type ReadObject } from './objects'
import { backgroundOf, cornersOf, opacityOf, outlineOf } from './paint'
import { textOf, textRoom } from './text'

/** A layer of the design to be, with what ties it to its object. */
export interface ReadLayer {
  type: 'FRAME' | 'TEXT'
  props: Partial<SceneNode> & Pick<SceneNode, 'name'>
  mark: Omit<RobloxObjectMark, 'layer' | 'look'>
  children: ReadLayer[]
}

export interface ReadScreen {
  root: ReadLayer
  layers: number
  notShown: string[]
}

export interface ScreenSize {
  width: number
  height: number
  /** How much of its top Roblox keeps for its own bar where the screen leaves room for it. */
  topBar: number
}

const MOST_LAYERS = 20_000
const DEEPEST = 200

const BOX_CLASSES = new Set([
  'Frame',
  'CanvasGroup',
  'ScrollingFrame',
  'ImageLabel',
  'ImageButton',
  'TextLabel',
  'TextButton',
  'TextBox',
  'ViewportFrame',
  'VideoFrame'
])

const NOT_SHOWN_MODIFIERS: Readonly<Record<string, string>> = {
  UIShadow: 'Shadows are not shown',
  UITableLayout: 'A table layout is not followed; its objects stand by their own positions',
  UIPageLayout: 'Pages are shown on top of each other',
  UIDragDetector: 'Dragging is not shown',
  Path2D: 'Lines drawn with Path2D are not shown'
}

export const isBox = ({ className }: Pick<ReadObject, 'className'>) => BOX_CLASSES.has(className)

const pair = ({ scale, offset }: UDim): [number, number] => [scale, offset]
const four = ({ x, y }: UDim2): RobloxUDim2 => [x.scale, x.offset, y.scale, y.offset]
const NOWHERE: RobloxUDim2 = [0, 0, 0, 0]

function paddingOf(object: ReadObject): RobloxObjectMark['padding'] {
  const padding = childOf(object, 'UIPadding')
  if (!padding) return undefined
  const side = (name: string): [number, number] =>
    pair(valueOf(padding, `Padding${name}`, 'UDim') ?? { scale: 0, offset: 0 })
  return [side('Left'), side('Right'), side('Top'), side('Bottom')]
}

function aspectOf(object: ReadObject): ObjectPlace['aspect'] {
  const constraint = childOf(object, 'UIAspectRatioConstraint')
  if (!constraint) return undefined
  const ratio = numberOf(constraint, 'AspectRatio') ?? 1
  const { AspectType, DominantAxis } = ROBLOX_ENUMS
  if (valueOf(constraint, 'AspectType', 'token') !== AspectType.ScaleWithParentSize)
    return { ratio, by: 'fit' }
  const tall = valueOf(constraint, 'DominantAxis', 'token') === DominantAxis.Height
  return { ratio, by: tall ? 'height' : 'width' }
}

const AUTOMATIC = [undefined, 'X', 'Y', 'XY'] as const
const SHARE_OF = [undefined, 'width', 'height'] as const

const finiteOrNone = (value: number) => (Number.isFinite(value) && value < 1e6 ? value : null)

/** What places an object, for one held by `unit` design pixels per pixel. */
function placeOf(object: ReadObject, unit: number): ObjectPlace {
  const anchor = valueOf(object, 'AnchorPoint', 'Vector2') ?? { x: 0, y: 0 }
  const position = valueOf(object, 'Position', 'UDim2')
  const size = valueOf(object, 'Size', 'UDim2')
  const limits = childOf(object, 'UISizeConstraint')
  const least = limits && valueOf(limits, 'MinSize', 'Vector2')
  const most = limits && valueOf(limits, 'MaxSize', 'Vector2')
  const scale = childOf(object, 'UIScale')
  const shareOf = SHARE_OF[valueOf(object, 'SizeConstraint', 'token') ?? 0]
  const automatic = AUTOMATIC[valueOf(object, 'AutomaticSize', 'token') ?? 0]
  const aspect = aspectOf(object)
  return {
    position: position ? four(position) : NOWHERE,
    size: size ? four(size) : NOWHERE,
    anchor: [anchor.x, anchor.y],
    unit,
    scale: (scale && numberOf(scale, 'Scale')) ?? 1,
    ...(shareOf && { shareOf }),
    ...(aspect && { aspect }),
    ...(least && { least: [least.x, least.y] }),
    ...(most && { most: [finiteOrNone(most.x), finiteOrNone(most.y)] }),
    ...(automatic && { automatic })
  }
}

type Path = RobloxObjectMark['path']

/** Each child with the step that leads to it: its name, and its turn among those of that name. */
export function steps(
  children: readonly ReadObject[]
): { child: ReadObject; step: Path[number] }[] {
  const seen = new Map<string, number>()
  return children.map((child) => {
    const nth = (seen.get(child.name) ?? 0) + 1
    seen.set(child.name, nth)
    return { child, step: { name: child.name, nth } }
  })
}

const layoutOf = (object: ReadObject) =>
  childOf(object, 'UIListLayout') ?? childOf(object, 'UIGridLayout')

function arranged(
  layout: ReadObject,
  items: readonly Arranged[],
  area: Rect,
  unit: number
): Map<ReadObject, Rect> {
  return layout.className === 'UIListLayout'
    ? arrangeList(layout, items, area, unit)
    : arrangeGrid(layout, items, area, unit)
}

class ScreenReader {
  readonly leftOut = new LeftOut()
  layers = 0
  readonly #extents = new Map<ReadObject, { width: number; height: number }>()

  /** How far what an object holds reaches, for one that is as large as that. */
  #extent(object: ReadObject, room: Rect, unit: number, depth: number) {
    const known = this.#extents.get(object)
    if (known) return known
    const extent = isTextObject(object)
      ? textRoom(object, room.width / unit)
      : { width: 0, height: 0 }
    extent.width *= unit
    extent.height *= unit
    if (depth < DEEPEST) {
      for (const { width, height, x, y } of this.#places(object, room, unit, depth).values()) {
        extent.width = Math.max(extent.width, x + width - room.x)
        extent.height = Math.max(extent.height, y + height - room.y)
      }
    }
    this.#extents.set(object, extent)
    return extent
  }

  /** An object's size, grown to what it holds along the ways it does that by itself. */
  #size(object: ReadObject, place: ObjectPlace, area: Rect, depth: number): [number, number] {
    const [width, height] = sizeIn(place, area)
    if (!place.automatic) return [width, height]
    const unit = place.unit * place.scale
    const room = areaOf(width, height, unit, { padding: paddingOf(object) })
    const extent = this.#extent(object, room, unit, depth + 1)
    const [beside, above] = [width - room.width, height - room.height]
    return [
      place.automatic === 'Y' ? width : Math.max(width, extent.width + beside),
      place.automatic === 'X' ? height : Math.max(height, extent.height + above)
    ]
  }

  /** Where each box an object holds stands in `area`, by its layout or by itself. */
  #places(object: ReadObject, area: Rect, unit: number, depth: number): Map<ReadObject, Rect> {
    const boxes = object.children.filter(isBox)
    const sizes = new Map(
      boxes.map((child) => [child, this.#size(child, placeOf(child, unit), area, depth)])
    )
    const layout = layoutOf(object)
    if (layout) {
      const items = boxes
        .filter((child) => valueOf(child, 'Visible', 'bool') !== false)
        .map((child) => {
          const [width, height] = sizes.get(child) ?? [0, 0]
          return { object: child, width, height }
        })
      return arranged(layout, items, area, unit)
    }
    return new Map(
      boxes.map((child) => {
        const place = placeOf(child, unit)
        const [width, height] = sizes.get(child) ?? [0, 0]
        const fixed: ObjectPlace = {
          ...place,
          size: [0, width / unit, 0, height / unit],
          scale: 1,
          aspect: undefined,
          least: undefined,
          most: undefined
        }
        return [child, placeIn(fixed, area)]
      })
    )
  }

  #canvas(object: ReadObject, width: number, height: number, unit: number) {
    if (object.className !== 'ScrollingFrame') return {}
    const saved = valueOf(object, 'CanvasSize', 'UDim2')
    const canvas: RobloxUDim2 = saved ? four(saved) : [0, 0, 2, 0]
    const grows = AUTOMATIC[valueOf(object, 'AutomaticCanvasSize', 'token') ?? 0]
    if (grows) {
      const room = areaOf(width, height, unit, { padding: paddingOf(object), canvas })
      const extent = this.#extent(object, room, unit, 0)
      if (grows !== 'Y') canvas[1] = Math.max(canvas[1], (extent.width + room.x) / unit)
      if (grows !== 'X') canvas[3] = Math.max(canvas[3], (extent.height + room.y) / unit)
    }
    const { x, y } = valueOf(object, 'CanvasPosition', 'Vector2') ?? { x: 0, y: 0 }
    const scrolled: [number, number] = [x, y]
    return { canvas, scrolled }
  }

  /** The layers of what `object` holds, the backmost first. */
  children(
    object: ReadObject,
    area: Rect,
    unit: number,
    path: Path,
    origin: Rect | null
  ): ReadLayer[] {
    if (path.length >= DEEPEST) {
      this.leftOut.add('Objects held too deep are not shown', object)
      return []
    }
    const places = this.#places(object, area, unit, path.length)
    const layout = layoutOf(object)
    const laidOutBy = layout && {
      className: layout.className,
      sizes: layout.className === 'UIGridLayout'
    }
    for (const child of object.children) this.#note(child)
    return steps(object.children)
      .filter(({ child }) => isBox(child))
      .toSorted((a, b) => (numberOf(a.child, 'ZIndex') ?? 1) - (numberOf(b.child, 'ZIndex') ?? 1))
      .map(({ child, step }, order) => {
        const place = placeOf(child, unit)
        const drawn = child.box
        const box = drawn
          ? { ...drawn, x: drawn.x - (origin?.x ?? 0), y: drawn.y - (origin?.y ?? 0) }
          : (places.get(child) ?? placeIn(place, area))
        return this.layer(
          child,
          child.path ?? [...path, step],
          box,
          { ...place, ...(laidOutBy && { laidOutBy }) },
          order
        )
      })
  }

  #note(child: ReadObject): void {
    const reason = NOT_SHOWN_MODIFIERS[child.className]
    if (reason) this.leftOut.add(reason, child)
  }

  /** An object that stands at `box` in what holds it, as a layer with all it holds. */
  layer(object: ReadObject, path: Path, box: Rect, place: ObjectPlace, order: number): ReadLayer {
    this.layers++
    if (this.layers > MOST_LAYERS)
      throw new Error(`The screen has more than ${MOST_LAYERS} objects, which is too many to open`)
    const unit = place.unit * place.scale
    const { width, height } = box
    const padding = paddingOf(object)
    const { canvas, scrolled } = this.#canvas(object, width, height, unit)
    const area = areaOf(width, height, unit, { padding, canvas, scrolled })
    const fills = backgroundOf(object, box, this.leftOut)
    const outline = outlineOf(object, box, unit, this.leftOut)
    const corners = cornersOf(object, box, unit)
    const inner = this.children(object, area, unit, path, object.box ?? null)
    // A list may give an object's box without what puts it there; a file leaves out only a zero.
    const saysPlace =
      !object.box || (object.properties.has('Position') && object.properties.has('Size'))
    const fullPlace: RobloxPlace = {
      ...place,
      box: [box.x, box.y, width, height],
      order,
      zIndex: numberOf(object, 'ZIndex') ?? 1,
      ...(!saysPlace && { unsaid: true })
    }
    const base = {
      referent: object.referent,
      path,
      className: object.className,
      place: fullPlace,
      corner: corners.saved
    }
    const placed = {
      name: object.name,
      ...box,
      rotation: numberOf(object, 'Rotation') ?? 0,
      visible: valueOf(object, 'Visible', 'bool') !== false
    }
    const text = isTextObject(object) ? textOf(object, area, unit, this.leftOut) : null
    const alone =
      text && fills.length === 0 && outline.strokes.length === 0 && inner.length === 0 && !padding
    if (alone) {
      const shown: RobloxUDim2 = [box.x + text.box.x, box.y, text.box.width, height]
      return {
        type: 'TEXT',
        props: {
          ...placed,
          ...text.props,
          x: shown[0],
          width: shown[2]
        },
        mark: {
          ...base,
          place: { ...fullPlace, shown },
          part: 'text',
          stroke: text.stroke,
          text: text.saved
        },
        children: []
      }
    }
    const children = [
      ...this.#picture(object, path, box),
      ...(text
        ? [
            {
              type: 'TEXT' as const,
              props: {
                name: 'Text',
                ...text.props,
                ...text.box
              },
              mark: {
                referent: object.referent,
                path,
                className: object.className,
                corner: 'offset' as const,
                part: 'text' as const,
                stroke: text.stroke,
                text: text.saved
              },
              children: []
            }
          ]
        : []),
      ...inner
    ]
    return {
      type: 'FRAME',
      props: {
        ...placed,
        fills,
        strokes: outline.strokes,
        ...corners.look,
        clipsContent: this.#clips(object),
        opacity: object.className === 'CanvasGroup' ? opacityOf(object, 'GroupTransparency') : 1
      },
      mark: {
        ...base,
        part: 'box',
        stroke: outline.saved,
        ...(padding && { padding }),
        ...(canvas && { canvas, scrolled })
      },
      children
    }
  }

  #clips(object: ReadObject): boolean {
    const plain = object.className === 'ScrollingFrame' || object.className === 'CanvasGroup'
    return valueOf(object, 'ClipsDescendants', 'bool') ?? plain
  }

  /** A stand-in for a picture that only Roblox can load. */
  #picture(object: ReadObject, path: Path, { width, height }: Rect): ReadLayer[] {
    const { className } = object
    if (className === 'ViewportFrame' || className === 'VideoFrame') {
      this.leftOut.add('Models and videos in a frame are not shown', object)
      return []
    }
    if (className !== 'ImageLabel' && className !== 'ImageButton') return []
    const address =
      valueOf(object, 'ImageContent', 'Content') ?? valueOf(object, 'Image', 'Content')
    const opacity = opacityOf(object, 'ImageTransparency')
    if (!address || opacity <= 0) return []
    this.leftOut.add('Pictures, which only Roblox can load, are shown as a grey box', object)
    return [
      {
        type: 'FRAME',
        props: {
          name: `Picture ${address}`,
          x: 0,
          y: 0,
          width,
          height,
          locked: true,
          clipsContent: false,
          fills: [
            {
              type: 'SOLID',
              color: { r: 0.5, g: 0.5, b: 0.5, a: 1 },
              opacity: 0.25 * opacity,
              visible: true
            }
          ]
        },
        mark: {
          referent: object.referent,
          path,
          className,
          part: 'picture',
          corner: 'offset',
          stroke: 'fixed'
        },
        children: []
      }
    ]
  }
}

const countLayers = (layers: readonly ReadLayer[]): number =>
  layers.reduce((count, { children }) => count + 1 + countLayers(children), 0)

const OLD_ORDER = 'The screen draws by ZIndex alone, so parts may lie in another order'

const { ScreenInsets } = ROBLOX_ENUMS

/** The pixels a screen is laid out on: a player's screen, or a sign's own. */
function surfaceOf(
  object: ReadObject,
  size: Pick<Rect, 'width' | 'height'>
): Pick<Rect, 'width' | 'height'> {
  if (object.className === 'SurfaceGui') {
    const surface = valueOf(object, 'CanvasSize', 'Vector2')
    if (surface) return { width: surface.x, height: surface.y }
  }
  if (object.className !== 'BillboardGui') return size
  const sign = valueOf(object, 'Size', 'UDim2')
  return sign && sign.x.offset > 0 && sign.y.offset > 0
    ? { width: sign.x.offset, height: sign.y.offset }
    : size
}

/** What a screen keeps free at its sides, Roblox's top bar among it. */
function screenPadding(object: ReadObject, topBar: number): RobloxObjectMark['padding'] {
  if (isBox(object)) return undefined
  const own = paddingOf(object)
  const insets = valueOf(object, 'ScreenInsets', 'token')
  const underBar =
    object.className === 'ScreenGui' &&
    valueOf(object, 'IgnoreGuiInset', 'bool') !== true &&
    insets !== ScreenInsets.None &&
    insets !== ScreenInsets.DeviceSafeInsets
  if (!underBar) return own
  const [left, right, top, bottom] = own ?? [
    [0, 0],
    [0, 0],
    [0, 0],
    [0, 0]
  ]
  return [left, right, [top[0], top[1] + topBar], bottom]
}

/** A Roblox screen, or one object of it, as the layers of a design. */
export function readScreen(
  { object, path }: { object: ReadObject; path: Path },
  size: ScreenSize
): ReadScreen {
  const reader = new ScreenReader()
  const { className } = object
  const isScreen = !isBox(object)
  const { width, height } = surfaceOf(object, size)
  if (valueOf(object, 'ScreenInsets', 'token') === ScreenInsets.TopbarSafeInsets)
    reader.leftOut.add('A screen beside Roblox’s top bar is shown below it', object)
  const padding = screenPadding(object, size.topBar)
  const order = valueOf(object, 'ZIndexBehavior', 'token')
  if (isScreen && order === ROBLOX_ENUMS.ZIndexBehavior.Global)
    reader.leftOut.add(OLD_ORDER, object)

  const scale = childOf(object, 'UIScale')
  const unit = (isScreen && scale && numberOf(scale, 'Scale')) || 1
  const area = areaOf(width, height, 1, { padding })
  const lone = () => {
    const place = placeOf(object, 1)
    const box = object.box ?? placeIn(place, area)
    return reader.layer(object, path.slice(-1), box, place, 0)
  }
  const children = isScreen ? reader.children(object, area, unit, [], null) : [lone()]
  const layers = countLayers(children)
  return {
    root: {
      type: 'FRAME',
      props: { name: object.name, x: 0, y: 0, width, height, fills: [], clipsContent: true },
      mark: {
        referent: object.referent,
        path: isScreen ? path : path.slice(0, -1),
        className: isScreen ? className : 'Folder',
        part: 'screen',
        corner: 'offset',
        stroke: 'fixed',
        ...(padding && { padding }),
        layers
      },
      children
    },
    layers: layers + 1,
    notShown: reader.leftOut.lines
  }
}
