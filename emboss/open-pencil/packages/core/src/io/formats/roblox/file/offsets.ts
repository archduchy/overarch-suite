import type { Rect, Vector } from '@open-pencil/scene-graph/primitives'

import { ROBLOX_ENUMS } from './enums'
import {
  float,
  token,
  type RobloxItem,
  type RobloxProperties,
  type RobloxValue,
  type UDim
} from './values'

/** What an object's lengths are shares of, and how many design pixels one of its offsets makes. */
export interface PixelFrame {
  box: Rect
  /** The room its list or grid shares out. */
  content: Rect
  /** What its padding is of: the box, or all it scrolls over. */
  padded: Rect
  /** The height of its letters, where it is a text. */
  textSize: number | null
  unit: number
}

const pixels = ({ scale, offset }: UDim, whole: number, unit: number): UDim => ({
  scale: 0,
  offset: (scale * whole) / unit + offset
})

/** A property's shares of `whole` across and down as pixels. */
export function inPixels(value: RobloxValue, whole: Vector, unit: number): RobloxValue {
  if (value.type === 'UDim') return { type: 'UDim', value: pixels(value.value, whole.x, unit) }
  if (value.type !== 'UDim2') return value
  const { x, y } = value.value
  return { type: 'UDim2', value: { x: pixels(x, whole.x, unit), y: pixels(y, whole.y, unit) } }
}

/** What each length of a modifier is a share of. */
function wholeOf(
  { className, properties }: RobloxItem,
  name: string,
  { box, content, padded }: PixelFrame
): Vector {
  const shorter = Math.min(box.width, box.height)
  if (className === 'UIListLayout') {
    const { FillDirection: direction } = properties
    const row = direction.value === ROBLOX_ENUMS.FillDirection.Horizontal
    return { x: row ? content.width : content.height, y: content.height }
  }
  if (className === 'UIGridLayout') return { x: content.width, y: content.height }
  if (className === 'UIPadding') {
    const across = name === 'PaddingLeft' || name === 'PaddingRight'
    return { x: across ? padded.width : padded.height, y: padded.height }
  }
  if (className === 'UIShadow' && name === 'Offset') return { x: box.width, y: box.height }
  return { x: shorter, y: shorter }
}

/** What a rounded share may be short of a whole pixel. */
const NEARLY_WHOLE = 0.05

/** A grid's lengths rounded down, as a cell too wide for its line would go to the next. */
function wholeDown(value: RobloxValue): RobloxValue {
  if (value.type !== 'UDim2') return value
  const down = ({ scale, offset }: UDim) => ({ scale, offset: Math.floor(offset + NEARLY_WHOLE) })
  return { type: 'UDim2', value: { x: down(value.value.x), y: down(value.value.y) } }
}

/** A modifier of an object with its lengths in pixels in place of shares. */
export function modifierInPixels(modifier: RobloxItem, frame: PixelFrame): RobloxItem {
  const properties: RobloxProperties = {}
  for (const [name, value] of Object.entries(modifier.properties)) {
    const made = inPixels(value, wholeOf(modifier, name, frame), frame.unit)
    properties[name] = modifier.className === 'UIGridLayout' ? wholeDown(made) : made
  }
  const { Thickness: thickness, StrokeSizingMode: sizing } = modifier.properties
  if (
    modifier.className === 'UIStroke' &&
    thickness.type === 'float' &&
    sizing.value === ROBLOX_ENUMS.StrokeSizingMode.ScaledSize
  ) {
    const whole = frame.textSize ?? Math.min(frame.box.width, frame.box.height)
    properties.Thickness = float((thickness.value * whole) / frame.unit)
    properties.StrokeSizingMode = token(ROBLOX_ENUMS.StrokeSizingMode.FixedSize)
  }
  return { ...modifier, properties }
}
