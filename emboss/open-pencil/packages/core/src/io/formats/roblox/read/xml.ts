import type { RobloxColor, SequenceStop, UDim } from '#core/io/formats/roblox/file/values'

import { readMarkup, type MarkupElement } from './markup'
import type { ReadObject, ReadValue } from './objects'

const childText = (element: MarkupElement, name: string) =>
  element.children.find((child) => child.name === name)?.text ?? ''
const numberIn = (element: MarkupElement, name: string) => finite(Number(childText(element, name)))
const finite = (value: number) => (Number.isFinite(value) ? value : 0)

const udim = (element: MarkupElement, axis: string): UDim => ({
  scale: numberIn(element, `${axis}S`),
  offset: numberIn(element, `${axis}O`)
})

/** A colour packed into one number, its highest byte the opacity Roblox leaves full. */
export function packedColor(packed: number): RobloxColor {
  const byte = (shift: number) => ((packed >>> shift) & 0xff) / 255
  return { r: byte(16), g: byte(8), b: byte(0) }
}

function colorValue(element: MarkupElement): RobloxColor {
  return element.children.length > 0
    ? { r: numberIn(element, 'R'), g: numberIn(element, 'G'), b: numberIn(element, 'B') }
    : packedColor(finite(Number(element.text)))
}

/** A sequence's stops, each of `size` numbers: its time, its value, and its envelope. */
function stopsOf<T>(
  { text }: MarkupElement,
  size: number,
  value: (numbers: number[]) => T
): SequenceStop<T>[] {
  const numbers = text.trim().split(/\s+/).map(Number).map(finite)
  const stops: SequenceStop<T>[] = []
  for (let at = 0; at + size <= numbers.length; at += size)
    stops.push({ at: numbers[at], value: value(numbers.slice(at + 1, at + size - 1)) })
  return stops
}

/** An address, whichever of its elements a file of that age puts it in. */
function contentAddress(element: MarkupElement): string | null {
  const address = (childText(element, 'uri') || childText(element, 'url') || element.text).trim()
  return address === '' || element.children.some(({ name }) => name === 'null') ? null : address
}

const READERS: Readonly<Record<string, (element: MarkupElement) => ReadValue>> = {
  string: ({ text }) => ({ type: 'string', value: text }),
  bool: ({ text }) => ({ type: 'bool', value: text.trim() === 'true' }),
  int: ({ text }) => ({ type: 'int', value: finite(Number(text)) }),
  int64: ({ text }) => ({ type: 'int', value: finite(Number(text)) }),
  float: ({ text }) => ({ type: 'float', value: finite(Number(text)) }),
  double: ({ text }) => ({ type: 'float', value: finite(Number(text)) }),
  token: ({ text }) => ({ type: 'token', value: finite(Number(text)) }),
  Vector2: (element) => ({
    type: 'Vector2',
    value: { x: numberIn(element, 'X'), y: numberIn(element, 'Y') }
  }),
  UDim: (element) => ({ type: 'UDim', value: udim(element, '') }),
  UDim2: (element) => ({
    type: 'UDim2',
    value: { x: udim(element, 'X'), y: udim(element, 'Y') }
  }),
  Rect2D: (element) => {
    const corner = (name: string) => {
      const found = element.children.find((child) => child.name === name)
      return found ? { x: numberIn(found, 'X'), y: numberIn(found, 'Y') } : { x: 0, y: 0 }
    }
    const [min, max] = [corner('min'), corner('max')]
    return {
      type: 'Rect',
      value: { x: min.x, y: min.y, width: max.x - min.x, height: max.y - min.y }
    }
  },
  Color3: (element) => ({ type: 'Color3', value: colorValue(element) }),
  Color3uint8: (element) => ({ type: 'Color3', value: colorValue(element) }),
  ColorSequence: (element) => ({
    type: 'ColorSequence',
    value: stopsOf(element, 5, ([r, g, b]) => ({ r, g, b }))
  }),
  NumberSequence: (element) => ({
    type: 'NumberSequence',
    value: stopsOf(element, 3, ([value]) => value)
  }),
  Font: (element) => {
    const family = element.children.find(({ name }) => name === 'Family')
    return {
      type: 'Font',
      value: {
        asset: (family && contentAddress(family)) ?? '',
        weight: numberIn(element, 'Weight'),
        italic: childText(element, 'Style').trim() === 'Italic'
      }
    }
  },
  Content: (element) => ({ type: 'Content', value: contentAddress(element) }),
  ContentId: (element) => ({ type: 'Content', value: contentAddress(element) })
}

function propertiesOf(item: MarkupElement): Map<string, ReadValue> {
  const properties = new Map<string, ReadValue>()
  const holder = item.children.find(({ name }) => name === 'Properties')
  for (const element of holder?.children ?? []) {
    const read = Object.hasOwn(READERS, element.name) ? READERS[element.name] : undefined
    const { name } = element.attributes
    if (read && name) properties.set(name, read(element))
  }
  return properties
}

/** Every `Item` in `holder` as `make` builds it from what it holds, however deep they nest. */
function objectsIn(holder: MarkupElement): ReadObject[] {
  return holder.children
    .filter(({ name }) => name === 'Item')
    .map((item) => {
      const properties = propertiesOf(item)
      const className = item.attributes.class ?? ''
      const name = properties.get('Name')
      return {
        className,
        name: name?.type === 'string' ? name.value : className,
        referent: item.attributes.referent ?? '',
        properties,
        children: objectsIn(item)
      }
    })
}

/** The outermost element of a `.rbxmx` or `.rbxlx` file. */
export function robloxMarkup(source: string): MarkupElement {
  const root = readMarkup(source.replace(/^\uFEFF/, ''))
  if (root.name !== 'roblox') throw new Error('This is not a Roblox model or place file')
  return root
}

/** The objects of a `.rbxmx` or `.rbxlx` file. */
export function readModelXML(source: string): ReadObject[] {
  return objectsIn(robloxMarkup(source))
}
