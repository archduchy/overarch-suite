import type { Rect } from '@open-pencil/scene-graph/primitives'

import type { RobloxValue } from '#core/io/formats/roblox/file/values'

/** A property as a file holds it: the kinds an export writes, and those only a screen has. */
export type ReadValue = RobloxValue

/** An instance of a Roblox file, with the properties a screen's look can depend on. */
export interface ReadObject {
  className: string
  name: string
  /** Its id in the file; empty where the source has none. */
  referent: string
  properties: ReadonlyMap<string, ReadValue>
  /** Where a running screen drew it, in the screen's pixels, when the source says so. */
  box?: Rect
  /** Its place from the screen down, when the source gives it by itself. */
  path?: { name: string; nth: number }[]
  children: ReadObject[]
}

type ValueOf<T extends ReadValue['type']> = Extract<ReadValue, { type: T }>['value']

/** A property's value where it has the type asked for. */
export function valueOf<T extends ReadValue['type']>(
  { properties }: Pick<ReadObject, 'properties'>,
  name: string,
  type: T
): ValueOf<T> | undefined {
  const value = properties.get(name)
  if (value?.type !== type) return undefined
  return value.value as ValueOf<T> | undefined
}

export const numberOf = (object: Pick<ReadObject, 'properties'>, name: string) =>
  valueOf(object, name, 'float') ?? valueOf(object, name, 'int')

export function childOf(object: ReadObject, className: string): ReadObject | undefined {
  return object.children.find((child) => child.className === className)
}

/** The objects that write text, by what they say until they are told otherwise. */
export const TEXT_CLASSES: Readonly<Record<string, string>> = {
  TextLabel: 'Label',
  TextButton: 'Button',
  TextBox: 'TextBox'
}

export const isTextObject = ({ className }: Pick<ReadObject, 'className'>) =>
  Object.hasOwn(TEXT_CLASSES, className)
