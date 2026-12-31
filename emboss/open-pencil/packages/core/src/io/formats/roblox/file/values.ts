import type { Color, Rect, Vector } from '@open-pencil/scene-graph/primitives'

/** A Roblox `UDim`: a share of the parent plus pixels, which Roblox keeps whole. */
export interface UDim {
  scale: number
  offset: number
}

export interface UDim2 {
  x: UDim
  y: UDim
}

export interface RobloxFontFace {
  asset: string
  weight: number
  italic: boolean
}

export type RobloxColor = Pick<Color, 'r' | 'g' | 'b'>

/** One stop of a colour or number sequence, its time from 0 to 1. */
export interface SequenceStop<T> {
  at: number
  value: T
}

/** A property's value with the type Studio saves it as. */
export type RobloxValue =
  | { type: 'string'; value: string }
  | { type: 'bool'; value: boolean }
  | { type: 'int'; value: number }
  | { type: 'float'; value: number }
  | { type: 'token'; value: number }
  | { type: 'Vector2'; value: Vector }
  | { type: 'UDim'; value: UDim }
  | { type: 'UDim2'; value: UDim2 }
  | { type: 'Rect'; value: Rect }
  | { type: 'Color3'; value: RobloxColor }
  | { type: 'ColorSequence'; value: SequenceStop<RobloxColor>[] }
  | { type: 'NumberSequence'; value: SequenceStop<number>[] }
  | { type: 'Font'; value: RobloxFontFace }
  /** An asset's address, or null for none yet. */
  | { type: 'Content'; value: string | null }

export type RobloxProperties = Record<string, RobloxValue>

/** An instance as the file holds it. */
export interface RobloxItem {
  className: string
  properties: RobloxProperties
  /** Attributes the person sees in Studio's Properties window. */
  attributes?: Record<string, string>
  children: RobloxItem[]
}

export const text = (value: string): RobloxValue => ({ type: 'string', value })
export const bool = (value: boolean): RobloxValue => ({ type: 'bool', value })
export const int = (value: number): RobloxValue => ({ type: 'int', value })
export const float = (value: number): RobloxValue => ({ type: 'float', value })
export const token = (value: number): RobloxValue => ({ type: 'token', value })
export const vector = (x: number, y: number): RobloxValue => ({ type: 'Vector2', value: { x, y } })
export const color = ({ r, g, b }: RobloxColor): RobloxValue => ({
  type: 'Color3',
  value: { r, g, b }
})
/** A length as a share of its parent alone. */
export const share = (scale: number): RobloxValue => ({
  type: 'UDim',
  value: { scale, offset: 0 }
})
/** A place or size as shares of its parent alone. */
export const shares = (x: number, y: number): RobloxValue => ({
  type: 'UDim2',
  value: { x: { scale: x, offset: 0 }, y: { scale: y, offset: 0 } }
})

/** An instance without children. */
export function item(className: string, properties: RobloxProperties): RobloxItem {
  return { className, properties: { Name: text(className), ...properties }, children: [] }
}
