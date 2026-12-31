import { fromUint8Array } from 'js-base64'

import type { RobloxColor, RobloxItem, RobloxValue, SequenceStop, UDim } from './values'

/** Characters XML 1.0 has no way to write, lone halves of a surrogate pair among them. */
const UNWRITABLE =
  // oxlint-disable-next-line no-control-regex -- These are the characters XML refuses.
  /[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]|[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g

/** `value` without the characters an XML file cannot hold. */
export function writableText(value: string): string {
  return value.replace(UNWRITABLE, '')
}

const ENTITIES: Readonly<Record<string, string>> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  // A parser turns a bare carriage return into a line feed.
  '\r': '&#13;'
}

function escapeXML(value: string): string {
  return writableText(value).replace(/[&<>"\r]/g, (character) => ENTITIES[character])
}

const DECIMALS = 6

/** A number as Studio reads it back: no exponent, no negative zero, no more digits than count. */
export function numberText(value: number): string {
  if (!Number.isFinite(value)) return '0'
  const fixed = value.toFixed(DECIMALS)
  const short = fixed.replace(/\.?0+$/, '')
  return short === '-0' ? '0' : short
}

const tag = (name: string, value: number) => `<${name}>${numberText(value)}</${name}>`
const udim = (axis: string, { scale, offset }: UDim) =>
  tag(`${axis}S`, scale) + tag(`${axis}O`, Math.round(offset))

/** A sequence's stops, each its time, its numbers, and the envelope Studio leaves at 0. */
function sequence<T>(stops: SequenceStop<T>[], numbers: (value: T) => number[]): string {
  return stops
    .map(({ at, value }) => `${[at, ...numbers(value), 0].map(numberText).join(' ')} `)
    .join('')
}

const rgb = ({ r, g, b }: RobloxColor) => [r, g, b]

/** A property as its element, the way Studio saves it. */
export function propertyXML(name: string, value: RobloxValue): string {
  const element = value.type === 'Rect' ? 'Rect2D' : value.type
  return `<${element} name="${name}">${valueXML(value)}</${element}>`
}

function valueXML(value: RobloxValue): string {
  switch (value.type) {
    case 'string':
      return escapeXML(value.value)
    case 'bool':
      return String(value.value)
    case 'int':
    case 'token':
      return String(Math.round(value.value))
    case 'float':
      return numberText(value.value)
    case 'Vector2':
      return tag('X', value.value.x) + tag('Y', value.value.y)
    case 'UDim':
      return udim('', value.value)
    case 'UDim2':
      return udim('X', value.value.x) + udim('Y', value.value.y)
    case 'Rect': {
      const { x, y, width, height } = value.value
      const corner = (across: number, down: number) => tag('X', across) + tag('Y', down)
      return `<min>${corner(x, y)}</min><max>${corner(x + width, y + height)}</max>`
    }
    case 'Color3':
      return tag('R', value.value.r) + tag('G', value.value.g) + tag('B', value.value.b)
    case 'ColorSequence':
      return sequence(value.value, rgb)
    case 'NumberSequence':
      return sequence(value.value, (each) => [each])
    case 'Font': {
      const { asset, weight, italic } = value.value
      const style = italic ? 'Italic' : 'Normal'
      return (
        `<Family><url>${escapeXML(asset)}</url></Family>` +
        `<Weight>${weight}</Weight><Style>${style}</Style>`
      )
    }
    case 'Content':
      return value.value === null ? '<null></null>' : `<uri>${escapeXML(value.value)}</uri>`
    default:
      return value satisfies never
  }
}

const ATTRIBUTE_STRING = 2

/** Attributes as Studio saves them: a count, then each name, its type, and its value. */
function attributesBytes(attributes: Readonly<Record<string, string>>): Uint8Array {
  const encoder = new TextEncoder()
  const bytes: number[] = []
  const count = (value: number) => {
    for (let shift = 0; shift < 32; shift += 8) bytes.push((value >>> shift) & 0xff)
  }
  const string = (value: string) => {
    const encoded = encoder.encode(value)
    count(encoded.length)
    for (const byte of encoded) bytes.push(byte)
  }
  const entries = Object.entries(attributes)
  count(entries.length)
  for (const [name, value] of entries) {
    string(name)
    bytes.push(ATTRIBUTE_STRING)
    string(value)
  }
  return Uint8Array.from(bytes)
}

/** An instance and all it holds, each line after `indent`. */
export function itemXML(item: RobloxItem, indent: string, nextReferent: () => string): string {
  const inner = `${indent}\t\t`
  const lines = [
    `${indent}<Item class="${item.className}" referent="${nextReferent()}">`,
    `${indent}\t<Properties>`,
    ...Object.entries(item.properties).map(([name, value]) => `${inner}${propertyXML(name, value)}`)
  ]
  if (item.attributes) {
    const saved = fromUint8Array(attributesBytes(item.attributes))
    lines.push(`${inner}<BinaryString name="AttributesSerialize">${saved}</BinaryString>`)
  }
  lines.push(`${indent}\t</Properties>`)
  for (const child of item.children) lines.push(itemXML(child, `${indent}\t`, nextReferent))
  lines.push(`${indent}</Item>`)
  return lines.join('\n')
}

/** `item` as a Roblox model file (`.rbxmx`), which Studio's Insert from File reads. */
export function modelXML(item: RobloxItem): string {
  let referents = 0
  return `<roblox version="4">\n${itemXML(item, '\t', () => `RBX${referents++}`)}\n</roblox>\n`
}
