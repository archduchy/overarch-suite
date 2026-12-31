import { DOMParser, type Element } from '@xmldom/xmldom'
import { toUint8Array } from 'js-base64'

import type { Rect, Vector } from '@open-pencil/scene-graph/primitives'
import { expectDefined } from '@open-pencil/test-support/assert'

/**
 * Roblox's side of an export: reads a model file again, checks it against what Roblox's engine
 * reference says of each class, and lays it out as a screen of any size would.
 *
 * The facts below are written out here on purpose, apart from the exporter's own tables.
 */
type PropertyType =
  | 'string'
  | 'bool'
  | 'int'
  | 'float'
  | 'Vector2'
  | 'UDim'
  | 'UDim2'
  | 'Color3'
  | 'ColorSequence'
  | 'NumberSequence'
  | 'Font'
  | 'Content'
  | 'Rect2D'
  | 'BinaryString'
/** An enum's name, saved as a `token` that is one of its numbers. */
type EnumName = `Enum.${string}`

const ENUM_NUMBERS: Readonly<Record<EnumName, readonly number[]>> = {
  'Enum.ApplyStrokeMode': [0, 1],
  'Enum.ApplyShadowMode': [0, 1],
  'Enum.AspectType': [0, 1],
  'Enum.BorderStrokePosition': [0, 1, 2],
  'Enum.DominantAxis': [0, 1],
  'Enum.FillDirection': [0, 1],
  'Enum.GradientType': [0, 1, 2, 3],
  'Enum.HorizontalAlignment': [0, 1, 2],
  'Enum.LineJoinMode': [0, 1, 2],
  'Enum.ScaleType': [0, 1, 2, 3, 4],
  'Enum.ScreenInsets': [0, 1, 2, 3],
  'Enum.ScrollingDirection': [1, 2, 4],
  'Enum.SortOrder': [0, 1, 2],
  'Enum.StrokeSizingMode': [0, 1],
  'Enum.TextXAlignment': [0, 1, 2],
  'Enum.TextYAlignment': [0, 1, 2],
  'Enum.UIFlexAlignment': [0, 1, 2, 3, 4],
  'Enum.UIFlexMode': [0, 1, 2, 3, 4],
  'Enum.VerticalAlignment': [0, 1, 2],
  'Enum.ZIndexBehavior': [0, 1]
}

type Members = Readonly<Record<string, PropertyType | EnumName>>
const INSTANCE: Members = { Name: 'string', AttributesSerialize: 'BinaryString' }
const GUI_OBJECT: Members = {
  ...INSTANCE,
  AnchorPoint: 'Vector2',
  BackgroundColor3: 'Color3',
  BackgroundTransparency: 'float',
  BorderSizePixel: 'int',
  ClipsDescendants: 'bool',
  LayoutOrder: 'int',
  Position: 'UDim2',
  Rotation: 'float',
  Size: 'UDim2',
  ZIndex: 'int'
}
const IMAGE: Members = {
  ...GUI_OBJECT,
  ImageColor3: 'Color3',
  ImageContent: 'Content',
  ImageTransparency: 'float',
  ScaleType: 'Enum.ScaleType',
  SliceCenter: 'Rect2D',
  SliceScale: 'float'
}
const TEXT: Members = {
  ...GUI_OBJECT,
  FontFace: 'Font',
  LineHeight: 'float',
  RichText: 'bool',
  Text: 'string',
  TextColor3: 'Color3',
  TextScaled: 'bool',
  TextSize: 'float',
  TextTransparency: 'float',
  TextWrapped: 'bool',
  TextXAlignment: 'Enum.TextXAlignment',
  TextYAlignment: 'Enum.TextYAlignment'
}
const CLASSES: Readonly<Record<string, Members>> = {
  ScreenGui: {
    ...INSTANCE,
    ResetOnSpawn: 'bool',
    ScreenInsets: 'Enum.ScreenInsets',
    ZIndexBehavior: 'Enum.ZIndexBehavior'
  },
  Frame: GUI_OBJECT,
  CanvasGroup: { ...GUI_OBJECT, GroupColor3: 'Color3', GroupTransparency: 'float' },
  ScrollingFrame: {
    ...GUI_OBJECT,
    CanvasSize: 'UDim2',
    ScrollBarThickness: 'int',
    ScrollingDirection: 'Enum.ScrollingDirection'
  },
  ImageLabel: IMAGE,
  ImageButton: { ...IMAGE, AutoButtonColor: 'bool' },
  TextLabel: TEXT,
  TextButton: { ...TEXT, AutoButtonColor: 'bool' },
  UIAspectRatioConstraint: {
    ...INSTANCE,
    AspectRatio: 'float',
    AspectType: 'Enum.AspectType',
    DominantAxis: 'Enum.DominantAxis'
  },
  UICorner: {
    ...INSTANCE,
    CornerRadius: 'UDim',
    TopLeftRadius: 'UDim',
    TopRightRadius: 'UDim',
    BottomRightRadius: 'UDim',
    BottomLeftRadius: 'UDim'
  },
  UIFlexItem: { ...INSTANCE, FlexMode: 'Enum.UIFlexMode' },
  UIGradient: {
    ...INSTANCE,
    Color: 'ColorSequence',
    Offset: 'Vector2',
    Rotation: 'float',
    Scale: 'float',
    Transparency: 'NumberSequence',
    Type: 'Enum.GradientType'
  },
  UIGridLayout: {
    ...INSTANCE,
    CellPadding: 'UDim2',
    CellSize: 'UDim2',
    FillDirection: 'Enum.FillDirection',
    FillDirectionMaxCells: 'int',
    HorizontalAlignment: 'Enum.HorizontalAlignment',
    SortOrder: 'Enum.SortOrder',
    VerticalAlignment: 'Enum.VerticalAlignment'
  },
  UIListLayout: {
    ...INSTANCE,
    FillDirection: 'Enum.FillDirection',
    HorizontalAlignment: 'Enum.HorizontalAlignment',
    HorizontalFlex: 'Enum.UIFlexAlignment',
    Padding: 'UDim',
    SortOrder: 'Enum.SortOrder',
    VerticalAlignment: 'Enum.VerticalAlignment',
    VerticalFlex: 'Enum.UIFlexAlignment'
  },
  UIPadding: {
    ...INSTANCE,
    PaddingBottom: 'UDim',
    PaddingLeft: 'UDim',
    PaddingRight: 'UDim',
    PaddingTop: 'UDim'
  },
  UIScale: { ...INSTANCE, Scale: 'float' },
  UIShadow: {
    ...INSTANCE,
    BlurRadius: 'UDim',
    Color: 'Color3',
    Inset: 'bool',
    Mode: 'Enum.ApplyShadowMode',
    Offset: 'UDim2',
    ShowBehindParent: 'bool',
    Transparency: 'float',
    ZIndex: 'int'
  },
  UITextSizeConstraint: { ...INSTANCE, MaxTextSize: 'int', MinTextSize: 'int' },
  UIStroke: {
    ...INSTANCE,
    ApplyStrokeMode: 'Enum.ApplyStrokeMode',
    BorderStrokePosition: 'Enum.BorderStrokePosition',
    Color: 'Color3',
    LineJoinMode: 'Enum.LineJoinMode',
    StrokeSizingMode: 'Enum.StrokeSizingMode',
    Thickness: 'float',
    Transparency: 'float'
  }
}
/** Numbers Roblox keeps from 0 to 1. */
const SHARES = /Transparency$/

const NUMBER = /^-?\d+(\.\d+)?$/
const WHOLE = /^-?\d+$/

/** An object of the file: its texts by property, its numbers by property and part. */
export interface StudioObject {
  className: string
  name: string
  texts: Record<string, string>
  numbers: Record<string, number[]>
  /** The `Picture` attribute, the name of the picture an image waits for. */
  picture: string | null
  children: StudioObject[]
  parent: StudioObject | null
}

const elements = (node: Element) =>
  Array.from(node.childNodes).filter((child): child is Element => child.nodeType === 1)

const isEnum = (type: PropertyType | EnumName): type is EnumName => type.startsWith('Enum.')

const tagsOf = (parts: readonly Element[]) => parts.map(({ tagName }) => tagName).join(' ')

const hasParts = (names: readonly string[]) => (_text: string, node: Element) => {
  const found = elements(node)
  return (
    tagsOf(found) === names.join(' ') && found.every((part) => NUMBER.test(part.textContent ?? ''))
  )
}

/** A box by two of its corners, the second one further right and down. */
function isBox(_text: string, node: Element): boolean {
  const corners = elements(node)
  const [x1, y1, x2, y2] = corners.flatMap((corner) =>
    elements(corner).map((part) => Number(part.textContent))
  )
  return tagsOf(corners) === 'min max' && x2 > x1 && y2 > y1
}

/** Whether stops of `width` numbers run from 0 to 1 in rising times, as Studio demands. */
const isSequence = (width: number) => (text: string) => {
  const numbers = text.trim().split(' ').map(Number)
  const times = numbers.filter((_, index) => index % width === 0)
  return (
    numbers.length % width === 0 &&
    numbers.every((number) => number >= 0 && number <= 1) &&
    times.length >= 2 &&
    times.length <= 20 &&
    times[0] === 0 &&
    times.at(-1) === 1 &&
    times.every((time, index) => index === 0 || time > times[index - 1])
  )
}

const FONT_PARTS = [
  /^rbxasset:\/\/fonts\/families\/\w+\.json$/,
  /^[1-9]00$/,
  /^(Normal|Italic)$/
] as const

function isFont(_text: string, node: Element): boolean {
  const parts = elements(node)
  return (
    tagsOf(parts) === 'Family Weight Style' &&
    FONT_PARTS.every((pattern, index) => pattern.test(parts[index].textContent ?? ''))
  )
}

function isContent(_text: string, node: Element): boolean {
  const [content] = elements(node)
  return (
    content.tagName === 'null' ||
    (content.tagName === 'uri' && /^rbxassetid:\/\/\d+$/.test(content.textContent ?? ''))
  )
}

const RIGHT: Readonly<Record<PropertyType, (text: string, node: Element) => boolean>> = {
  string: () => true,
  bool: (text) => text === 'true' || text === 'false',
  int: (text) => WHOLE.test(text),
  float: (text) => NUMBER.test(text),
  Vector2: hasParts(['X', 'Y']),
  UDim: hasParts(['S', 'O']),
  UDim2: hasParts(['XS', 'XO', 'YS', 'YO']),
  Color3: hasParts(['R', 'G', 'B']),
  ColorSequence: isSequence(5),
  NumberSequence: isSequence(3),
  Font: isFont,
  Content: isContent,
  Rect2D: isBox,
  BinaryString: () => true
}

/** What is wrong with a property's value, or null. */
function valueProblem(type: PropertyType | EnumName, tag: string, node: Element): string | null {
  const text = node.textContent ?? ''
  if (isEnum(type))
    return tag === 'token' && WHOLE.test(text) && ENUM_NUMBERS[type].includes(Number(text))
      ? null
      : `is ${tag} ${text}, no number of ${type}`
  if (tag !== type) return `is saved as ${tag}, not ${type}`
  return RIGHT[type](text, node) ? null : `is ${text}`
}

function numbersOf(node: Element): number[] {
  const parts = elements(node).flatMap((part) => {
    const inner = elements(part)
    return inner.length > 0 ? inner : [part]
  })
  const texts = parts.length > 0 ? parts.map((part) => part.textContent ?? '') : [node.textContent]
  return texts.flatMap((text) => (text ?? '').trim().split(' ').map(Number))
}

/** The one string attribute an image has: a count, its name, type 2, and its value. */
function pictureAttribute(saved: string): string {
  const bytes = Buffer.from(toUint8Array(saved))
  const nameEnd = 8 + bytes.readUInt32LE(4)
  if (bytes.readUInt32LE(0) !== 1 || bytes.toString('utf8', 8, nameEnd) !== 'Picture')
    throw new Error('Not one attribute called Picture')
  if (bytes[nameEnd] !== 2) throw new Error('The attribute is no string')
  const start = nameEnd + 5
  const value = bytes.subarray(start)
  if (value.length !== bytes.readUInt32LE(nameEnd + 1)) throw new Error('A wrong length')
  return value.toString('utf8')
}

/** Reads a `.rbxmx`, throwing on XML that is not well formed; `problems` gets what is wrong. */
export function readModel(xml: string): { gui: StudioObject; problems: string[] } {
  const problems: string[] = []
  const document = new DOMParser({
    onError: (level, message) => {
      throw new Error(`${level}: ${message}`)
    }
  }).parseFromString(xml, 'text/xml')
  const root = expectDefined(document.documentElement, 'the root element')
  if (root.tagName !== 'roblox' || root.getAttribute('version') !== '4')
    problems.push('The root is not <roblox version="4">')
  const referents = new Set<string>()

  const read = (node: Element, parent: StudioObject | null): StudioObject => {
    const className = node.getAttribute('class') ?? ''
    const members = CLASSES[className] ?? {}
    if (!(className in CLASSES)) problems.push(`There is no class ${className}`)
    const referent = node.getAttribute('referent') ?? ''
    if (!referent || referents.has(referent)) problems.push(`The referent ${referent} is not new`)
    referents.add(referent)
    const [properties, ...items] = elements(node)
    const object: StudioObject = {
      className,
      name: '',
      texts: {},
      numbers: {},
      picture: null,
      children: [],
      parent
    }
    for (const property of elements(properties)) {
      const name = property.getAttribute('name') ?? ''
      const type = members[name]
      const problem = type
        ? valueProblem(type, property.tagName, property)
        : 'is no property of the class'
      if (problem) problems.push(`${className}.${name} ${problem}`)
      if (name in object.texts) problems.push(`${className}.${name} is there twice`)
      object.texts[name] = property.textContent ?? ''
      object.numbers[name] = numbersOf(property)
      if (SHARES.test(name) && object.numbers[name].some((number) => number < 0 || number > 1))
        problems.push(`${className}.${name} is ${object.texts[name]}`)
    }
    object.name = object.texts.Name
    if (object.texts.AttributesSerialize)
      object.picture = pictureAttribute(object.texts.AttributesSerialize)
    object.children = items.map((item) => read(item, object))
    return object
  }
  const items = elements(root)
  if (items.length !== 1) problems.push('There is not one object in the file')
  return { gui: read(items[0], null), problems }
}

const isDrawn = ({ className }: StudioObject) => !className.startsWith('UI')
export const modifier = (object: StudioObject, className: string) =>
  object.children.find((child) => child.className === className)
/** What an object holds, in the order it is drawn. */
export const drawnChildren = (object: StudioObject): StudioObject[] =>
  object.children
    .filter(isDrawn)
    .toSorted((a, b) => (a.numbers.ZIndex?.[0] ?? 1) - (b.numbers.ZIndex?.[0] ?? 1))

const udim = ([scale, offset]: number[], whole: number) => scale * whole + offset

function padded(object: StudioObject, box: Rect, unit: number): Rect {
  const padding = modifier(object, 'UIPadding')
  if (!padding) return box
  const side = (name: string, whole: number) => {
    const [scale, offset] = padding.numbers[name]
    return udim([scale, offset * unit], whole)
  }
  const left = side('PaddingLeft', box.width)
  const top = side('PaddingTop', box.height)
  return {
    x: box.x + left,
    y: box.y + top,
    width: box.width - left - side('PaddingRight', box.width),
    height: box.height - top - side('PaddingBottom', box.height)
  }
}

/** How much larger an object's own `UIScale` makes it. */
const ownScale = (object: StudioObject) => modifier(object, 'UIScale')?.numbers.Scale[0] ?? 1

/** An object's size in `holder`, where every offset is `unit` pixels of the screen. */
function sizeIn(object: StudioObject, holder: Rect, unit: number): Vector {
  const { numbers } = object
  const [xs, xo, ys, yo] = numbers.Size
  const scale = ownScale(object)
  const size = {
    x: udim([xs, xo * unit], holder.width) * scale,
    y: udim([ys, yo * unit], holder.height) * scale
  }
  const aspect = modifier(object, 'UIAspectRatioConstraint')
  if (!aspect) return size
  const [ratio] = aspect.numbers.AspectRatio
  return { x: Math.min(size.x, size.y * ratio), y: Math.min(size.y, size.x / ratio) }
}

/** How far along its room a list's alignment puts what it holds, by Roblox's enum numbers. */
const HORIZONTAL_SHARE = [0.5, 0, 1]
const VERTICAL_SHARE = [0.5, 0, 1]

function listed(
  list: StudioObject,
  children: StudioObject[],
  content: Rect,
  unit: number
): Map<StudioObject, Rect> {
  const row = list.numbers.FillDirection[0] === 0
  const ordered = children.toSorted((a, b) => a.numbers.LayoutOrder[0] - b.numbers.LayoutOrder[0])
  const room = row ? content.width : content.height
  const sizes = ordered.map((child) => sizeIn(child, content, unit))
  const lengths = sizes.map((size) => (row ? size.x : size.y))
  const [gapShare, gapOffset] = list.numbers.Padding
  let gap = udim([gapShare, gapOffset * unit], room)
  const sum = () => lengths.reduce((total, length) => total + length, 0)
  const free = room - sum() - gap * (ordered.length - 1)
  const filling = ordered.filter(
    (child) => modifier(child, 'UIFlexItem')?.numbers.FlexMode[0] === 3
  )
  ordered.forEach((child, index) => {
    if (filling.includes(child)) lengths[index] += free / filling.length
  })
  const flex = (row ? list.numbers.HorizontalFlex : list.numbers.VerticalFlex)?.[0] ?? 0
  // SpaceBetween shares what is free among the gaps.
  if (flex === 3 && free > 0) gap += free / (ordered.length - 1)
  const alongShare = row
    ? HORIZONTAL_SHARE[list.numbers.HorizontalAlignment[0]]
    : VERTICAL_SHARE[list.numbers.VerticalAlignment[0]]
  const acrossShare = row
    ? VERTICAL_SHARE[list.numbers.VerticalAlignment[0]]
    : HORIZONTAL_SHARE[list.numbers.HorizontalAlignment[0]]
  let at = (room - sum() - gap * (ordered.length - 1)) * alongShare
  const places = new Map<StudioObject, Rect>()
  ordered.forEach((child, index) => {
    const length = lengths[index]
    places.set(
      child,
      row
        ? {
            x: content.x + at,
            y: content.y + (content.height - sizes[index].y) * acrossShare,
            width: length,
            height: sizes[index].y
          }
        : {
            x: content.x + (content.width - sizes[index].x) * acrossShare,
            y: content.y + at,
            width: sizes[index].x,
            height: length
          }
    )
    at += length + gap
  })
  return places
}

/** Where a grid puts its cells: as many to a line as fit, but no more than its limit. */
function inGrid(
  grid: StudioObject,
  children: StudioObject[],
  content: Rect,
  unit: number
): Map<StudioObject, Rect> {
  const { numbers } = grid
  const across = ([xs, xo]: number[]) => udim([xs, xo * unit], content.width)
  const down = ([, , ys, yo]: number[]) => udim([ys, yo * unit], content.height)
  const cell = { x: across(numbers.CellSize), y: down(numbers.CellSize) }
  const gap = { x: across(numbers.CellPadding), y: down(numbers.CellPadding) }
  const byRows = numbers.FillDirection[0] === 0
  const [length, room, space] = byRows
    ? [cell.x, content.width, gap.x]
    : [cell.y, content.height, gap.y]
  const fitting = Math.max(1, Math.floor((room + space) / (length + space)))
  const most = numbers.FillDirectionMaxCells[0] || fitting
  const line = Math.min(fitting, most)
  const lines = Math.ceil(children.length / line)
  const inLine = Math.min(line, children.length)
  const [columns, rows] = byRows ? [inLine, lines] : [lines, inLine]
  const taken = {
    x: columns * cell.x + (columns - 1) * gap.x,
    y: rows * cell.y + (rows - 1) * gap.y
  }
  const left =
    content.x + (content.width - taken.x) * HORIZONTAL_SHARE[numbers.HorizontalAlignment[0]]
  const top = content.y + (content.height - taken.y) * VERTICAL_SHARE[numbers.VerticalAlignment[0]]
  const ordered = children.toSorted((a, b) => a.numbers.LayoutOrder[0] - b.numbers.LayoutOrder[0])
  return new Map(
    ordered.map((child, index) => {
      const [along, over] = [index % line, Math.floor(index / line)]
      const [column, row] = byRows ? [along, over] : [over, along]
      const x = left + column * (cell.x + gap.x)
      const y = top + row * (cell.y + gap.y)
      return [child, { x, y, width: cell.x, height: cell.y }]
    })
  )
}

/** All a scrolling frame scrolls over, at its start; for others their box. */
function canvasOf(object: StudioObject, box: Rect, unit: number): Rect {
  if (object.className !== 'ScrollingFrame') return box
  const [xs, xo, ys, yo] = object.numbers.CanvasSize
  return {
    ...box,
    width: Math.max(box.width, udim([xs, xo * unit], box.width)),
    height: Math.max(box.height, udim([ys, yo * unit], box.height))
  }
}

/** Where Roblox puts everything drawn on a screen of `width` by `height`, before turning it. */
export function layOut(gui: StudioObject, width: number, height: number): Map<StudioObject, Rect> {
  const boxes = new Map<StudioObject, Rect>()
  const place = (object: StudioObject, box: Rect, outerUnit: number) => {
    boxes.set(object, box)
    const unit = outerUnit * ownScale(object)
    const content = padded(object, canvasOf(object, box, unit), unit)
    const children = object.children.filter(isDrawn)
    const list = modifier(object, 'UIListLayout')
    const grid = modifier(object, 'UIGridLayout')
    let places: Map<StudioObject, Rect> | null = null
    if (list) places = listed(list, children, content, unit)
    else if (grid) places = inGrid(grid, children, content, unit)
    for (const child of children) {
      const size = sizeIn(child, content, unit)
      const [xs, xo, ys, yo] = child.numbers.Position
      const [anchorX, anchorY] = child.numbers.AnchorPoint
      place(
        child,
        places?.get(child) ?? {
          x: content.x + udim([xs, xo * unit], content.width) - anchorX * size.x,
          y: content.y + udim([ys, yo * unit], content.height) - anchorY * size.y,
          width: size.x,
          height: size.y
        },
        unit
      )
    }
  }
  place(gui, { x: 0, y: 0, width, height }, 1)
  return boxes
}
