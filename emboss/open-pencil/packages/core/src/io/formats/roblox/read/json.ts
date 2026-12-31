import * as v from 'valibot'

import { tryParseColor } from '@open-pencil/scene-graph/color'
import { errorMessage } from '@open-pencil/std/errors'

import type { RobloxColor } from '#core/io/formats/roblox/file/values'

import type { ReadObject, ReadValue } from './objects'

const finiteSchema = v.pipe(v.number(), v.finite())
const lengthSchema = v.pipe(finiteSchema, v.minValue(0))
const nameSchema = v.pipe(v.string(), v.maxLength(1024))

const numbersOf = <const T extends number>(count: T) =>
  v.pipe(v.array(finiteSchema), v.length(count, `takes ${count} numbers`))

/** A property as its Roblox type and the numbers, text, or switch it holds. */
const propertySchema = v.variant('type', [
  v.object({ type: v.literal('string'), value: v.string() }),
  v.object({ type: v.literal('bool'), value: v.boolean() }),
  v.object({ type: v.picklist(['int', 'float', 'token']), value: finiteSchema }),
  v.object({ type: v.picklist(['Vector2', 'UDim']), value: numbersOf(2) }),
  v.object({ type: v.literal('UDim2'), value: numbersOf(4) }),
  v.object({ type: v.literal('Color3'), value: numbersOf(3) }),
  v.object({ type: v.literal('ColorSequence'), value: v.array(numbersOf(4)) }),
  v.object({ type: v.literal('NumberSequence'), value: v.array(numbersOf(2)) }),
  v.object({
    type: v.literal('Font'),
    value: v.object({ asset: v.string(), weight: finiteSchema, italic: v.boolean() })
  }),
  v.object({ type: v.literal('Content'), value: v.nullable(v.string()) })
])

interface ListedObject {
  name: string
  class?: string
  path?: string[]
  x?: number
  y?: number
  width?: number
  height?: number
  color?: string
  transparency?: number
  text?: string
  textSize?: number
  textColor?: string
  radius?: number
  visible?: boolean
  properties?: Record<string, v.InferOutput<typeof propertySchema>>
  children?: ListedObject[]
}

const listedObjectSchema: v.GenericSchema<unknown, ListedObject> = v.object({
  name: nameSchema,
  class: v.optional(nameSchema),
  path: v.optional(v.pipe(v.array(nameSchema), v.minLength(1), v.maxLength(256))),
  x: v.optional(finiteSchema),
  y: v.optional(finiteSchema),
  width: v.optional(lengthSchema),
  height: v.optional(lengthSchema),
  color: v.optional(v.string()),
  transparency: v.optional(finiteSchema),
  text: v.optional(v.string()),
  textSize: v.optional(lengthSchema),
  textColor: v.optional(v.string()),
  radius: v.optional(lengthSchema),
  visible: v.optional(v.boolean()),
  properties: v.optional(v.record(v.string(), propertySchema)),
  children: v.optional(v.array(v.lazy(() => listedObjectSchema)))
})

const objectsSchema = v.pipe(v.array(listedObjectSchema), v.minLength(1, 'has no objects'))

const listSchema = v.union([
  objectsSchema,
  v.object({
    name: v.optional(nameSchema),
    class: v.optional(nameSchema),
    /** The screen's own place in the game, from the service that holds it. */
    path: v.optional(v.array(nameSchema)),
    width: v.optional(lengthSchema),
    height: v.optional(lengthSchema),
    properties: v.optional(v.record(v.string(), propertySchema)),
    objects: objectsSchema
  })
])

export interface ListedScreen {
  screen: ReadObject
  path: { name: string; nth: number }[]
  size: { width: number; height: number } | null
}

const rgb = ([r, g, b]: readonly number[]): RobloxColor => ({ r, g, b })

function valueFrom(property: v.InferOutput<typeof propertySchema>): ReadValue {
  switch (property.type) {
    case 'Vector2':
      return { type: 'Vector2', value: { x: property.value[0], y: property.value[1] } }
    case 'UDim':
      return { type: 'UDim', value: { scale: property.value[0], offset: property.value[1] } }
    case 'UDim2': {
      const [xScale, xOffset, yScale, yOffset] = property.value
      return {
        type: 'UDim2',
        value: { x: { scale: xScale, offset: xOffset }, y: { scale: yScale, offset: yOffset } }
      }
    }
    case 'Color3':
      return { type: 'Color3', value: rgb(property.value) }
    case 'ColorSequence':
      return {
        type: 'ColorSequence',
        value: property.value.map(([at, ...color]) => ({ at, value: rgb(color) }))
      }
    case 'NumberSequence':
      return { type: 'NumberSequence', value: property.value.map(([at, value]) => ({ at, value })) }
    default:
      return property
  }
}

function colorFrom(written: string | undefined): ReadValue | undefined {
  if (written === undefined) return undefined
  const value = tryParseColor(written)
  if (!value) throw new Error(`"${written}" is not a colour; write it like #1a2b3c`)
  return { type: 'Color3', value }
}

function propertiesOf(listed: ListedObject): Map<string, ReadValue> {
  const properties = new Map<string, ReadValue>()
  for (const [key, property] of Object.entries(listed.properties ?? {}))
    properties.set(key, valueFrom(property))
  const plain = (key: string, value: ReadValue | undefined) => {
    if (value && !properties.has(key)) properties.set(key, value)
  }
  const float = (value: number | undefined): ReadValue | undefined =>
    value === undefined ? undefined : { type: 'float', value }
  plain('BackgroundColor3', colorFrom(listed.color))
  // A rectangle without a colour is only there for its place, and has no border of its own.
  plain('BackgroundTransparency', float(listed.transparency ?? (listed.color ? 0 : 1)))
  plain('BorderSizePixel', { type: 'int', value: 0 })
  plain('Text', listed.text === undefined ? undefined : { type: 'string', value: listed.text })
  plain('TextSize', float(listed.textSize))
  plain('TextColor3', colorFrom(listed.textColor))
  plain(
    'Visible',
    listed.visible === undefined ? undefined : { type: 'bool', value: listed.visible }
  )
  return properties
}

const stepsTo = (path: readonly string[]) => path.map((each) => ({ name: each, nth: 1 }))

function objectFrom(listed: ListedObject): ReadObject {
  const { x, y, width, height, radius } = listed
  const boxed = x !== undefined && y !== undefined && width !== undefined && height !== undefined
  const children = (listed.children ?? []).map(objectFrom)
  if (radius)
    children.push({
      className: 'UICorner',
      name: 'UICorner',
      referent: '',
      properties: new Map([
        ['CornerRadius', { type: 'UDim', value: { scale: 0, offset: radius } }]
      ]),
      children: []
    })
  return {
    className: listed.class ?? (listed.text === undefined ? 'Frame' : 'TextLabel'),
    name: listed.name,
    referent: '',
    properties: propertiesOf(listed),
    ...(boxed && { box: { x, y, width, height } }),
    ...(listed.path && { path: stepsTo(listed.path) }),
    children
  }
}

/** A screen given as a list of rectangles, or as the tree a script read from a running game. */
export function readListedScreen(source: string): ListedScreen {
  let parsed: unknown
  try {
    parsed = JSON.parse(source)
  } catch (error) {
    throw new Error(`This is not valid JSON: ${errorMessage(error)}`, { cause: error })
  }
  const result = v.safeParse(listSchema, parsed)
  if (!result.success) {
    const [issue] = v.flatten(result.issues).root ?? result.issues.map(({ message }) => message)
    throw new Error(`The list of objects cannot be read: ${issue}`)
  }
  const list = Array.isArray(result.output) ? { objects: result.output } : result.output
  const { width, height } = list as { width?: number; height?: number }
  const {
    name: title = 'Screen',
    class: className = 'ScreenGui',
    path,
    properties
  } = list as Partial<ListedObject>
  return {
    screen: {
      className,
      name: title,
      referent: '',
      properties: new Map(
        Object.entries(properties ?? {}).map(([key, property]) => [key, valueFrom(property)])
      ),
      children: list.objects.map(objectFrom)
    },
    path: stepsTo(path ?? [title]),
    size: width && height ? { width, height } : null
  }
}
