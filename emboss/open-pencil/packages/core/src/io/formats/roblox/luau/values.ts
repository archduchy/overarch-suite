import { ROBLOX_ENUMS } from '#core/io/formats/roblox/file/enums'
import type {
  RobloxProperties,
  RobloxValue,
  SequenceStop,
  UDim,
  UDim2
} from '#core/io/formats/roblox/file/values'
import { numberText } from '#core/io/formats/roblox/file/xml'

/**
 * Signs that would end a string, break its line, or, as the marks for writing direction do, make
 * the script look different from what it does.
 */
const UNSAFE = /["\\\p{Cc}\p{Bidi_Control}\u2028\u2029]/gu

/** `text` between quotes in Luau, whatever it holds. */
export const quoted = (text: string) =>
  `"${text.replace(UNSAFE, (sign) =>
    sign === '"' || sign === '\\' ? `\\${sign}` : `\\u{${sign.codePointAt(0)?.toString(16)}}`
  )}"`

/** The enums of the properties that are not called like their enum. */
const ENUM_OF: Readonly<Record<string, keyof typeof ROBLOX_ENUMS>> = {
  TileMode: 'GradientTileMode',
  Type: 'GradientType',
  HorizontalFlex: 'UIFlexAlignment',
  VerticalFlex: 'UIFlexAlignment',
  FlexMode: 'UIFlexMode'
}

const isEnum = (name: string): name is keyof typeof ROBLOX_ENUMS =>
  Object.hasOwn(ROBLOX_ENUMS, name)

function enumLuau(property: string, value: number): string {
  const name = Object.hasOwn(ENUM_OF, property) ? ENUM_OF[property] : property
  const item =
    isEnum(name) && Object.entries(ROBLOX_ENUMS[name]).find(([, number]) => number === value)?.[0]
  if (!item) throw new Error(`Roblox has no name for ${property} = ${value}`)
  return `Enum.${name}.${item}`
}

const numbers = (...values: number[]) => values.map(numberText).join(', ')
const udim = ({ scale, offset }: UDim) => numbers(scale, Math.round(offset))

function udim2({ x, y }: UDim2): string {
  if (x.offset === 0 && y.offset === 0) return `UDim2.fromScale(${numbers(x.scale, y.scale)})`
  if (x.scale === 0 && y.scale === 0)
    return `UDim2.fromOffset(${numbers(Math.round(x.offset), Math.round(y.offset))})`
  return `UDim2.new(${udim(x)}, ${udim(y)})`
}

/** A sequence, whose first and last stop Roblox wants at 0 and 1. */
function sequence<T>(
  kind: 'ColorSequence' | 'NumberSequence',
  stops: readonly SequenceStop<T>[],
  value: (value: T) => string
): string {
  const inside = stops
    .map((stop) => `${kind}Keypoint.new(${numbers(stop.at)}, ${value(stop.value)})`)
    .join(', ')
  return `${kind}.new({ ${inside} })`
}

/** The value of `property` as Luau writes it. */
export function valueLuau(property: string, value: RobloxValue): string {
  switch (value.type) {
    case 'string':
      return quoted(value.value)
    case 'bool':
      return String(value.value)
    case 'int':
      return String(Math.round(value.value))
    case 'float':
      return numberText(value.value)
    case 'token':
      return enumLuau(property, value.value)
    case 'Vector2':
      return `Vector2.new(${numbers(value.value.x, value.value.y)})`
    case 'UDim':
      return `UDim.new(${udim(value.value)})`
    case 'UDim2':
      return udim2(value.value)
    case 'Rect': {
      const { x, y, width, height } = value.value
      return `Rect.new(${numbers(x, y, x + width, y + height)})`
    }
    case 'Color3':
      return `Color3.new(${numbers(value.value.r, value.value.g, value.value.b)})`
    case 'ColorSequence':
      return sequence(
        'ColorSequence',
        value.value,
        ({ r, g, b }) => `Color3.new(${numbers(r, g, b)})`
      )
    case 'NumberSequence':
      return sequence('NumberSequence', value.value, (each) => numbers(each))
    case 'Font': {
      const { asset, weight, italic } = value.value
      const style = italic ? 'Italic' : 'Normal'
      return `Font.new(${quoted(asset)}, Enum.FontWeight:FromValue(${weight}), Enum.FontStyle.${style})`
    }
    case 'Content':
      return value.value === null ? 'Content.none' : `Content.fromUri(${quoted(value.value)})`
    default:
      return value satisfies never
  }
}

/** Properties as a Luau table. */
export function propertiesLuau(properties: RobloxProperties): string {
  const fields = Object.entries(properties).map(
    ([name, value]) => `${name} = ${valueLuau(name, value)}`
  )
  return fields.length === 0 ? '{}' : `{ ${fields.join(', ')} }`
}
