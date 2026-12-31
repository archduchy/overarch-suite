import type { Rect, Size } from '@open-pencil/scene-graph/primitives'

import { TOP_BAR } from '#core/io/formats/roblox/read'
import {
  DEVICE_GROUPS,
  deviceFrame,
  type DevicePreset,
  type DeviceShape
} from '#core/prototype/device'

export type CoveredBy = 'camera' | 'top_bar' | 'thumbstick' | 'jump_button'

/** A part of the screen that something other than the game's own screens is on. */
export interface CoveredArea {
  by: CoveredBy
  box: Rect
}

/** A device as a Roblox game sees it, held upright or on its side. */
export interface RobloxDevice {
  name: string
  screen: Size
  /** How round the corners of its screen are. */
  radius: number
  /** Where Roblox puts a ScreenGui that keeps clear of its bar and of the device's edges. */
  safe: Rect
  covered: CoveredArea[]
}

/** The points a device's system keeps free at its top, held upright, and at its bottom. */
interface SystemEdges {
  top: number
  bottom: number
  /** The same bottom with the device on its side. */
  bottomTurned: number
  /** Whether a device on its side keeps the top's room at both ends. */
  bothEnds: boolean
}

const NO_EDGES: SystemEdges = { top: 0, bottom: 0, bottomTurned: 0, bothEnds: false }

/** Apple's safe areas in points; an Android phone keeps the row of its camera free. */
const EDGES: Partial<Record<DeviceShape, SystemEdges>> = {
  'pill-phone': { top: 62, bottom: 34, bottomTurned: 21, bothEnds: true },
  'notch-phone': { top: 47, bottom: 34, bottomTurned: 21, bothEnds: true }
}

const TOUCHED: ReadonlySet<DeviceShape> = new Set<DeviceShape>([
  'pill-phone',
  'notch-phone',
  'hole-phone',
  'button-phone',
  'tablet'
])

const chosen = DEVICE_GROUPS.filter(({ id }) => id !== 'watch').flatMap(({ presets }) => presets)

/** The devices a preview can be of. */
export const PREVIEW_DEVICES = chosen.map(({ name }) => name)

/** `box` within the screen. */
function onScreen(box: Rect, { width, height }: Size): Rect {
  const x = Math.max(0, box.x)
  const y = Math.max(0, box.y)
  return {
    x,
    y,
    width: Math.min(width, box.x + box.width) - x,
    height: Math.min(height, box.y + box.height) - y
  }
}

/** The shorter side up to which Roblox's touch buttons are small. */
const SMALL_SCREEN = 500
const SMALL_JUMP = 70
const LARGE_JUMP = 120
/** How far the thumbstick's area reaches past the safe area, to the left and down. */
const STICK_REACH = 100

/** The areas of Roblox's own touch controls, as its player scripts place them in `safe`. */
function touchControls(safe: Rect, screen: Size): CoveredArea[] {
  const { x, y, width, height } = safe
  const upright = screen.height > screen.width
  const from = height * (upright ? 0.6 : 1 / 3)
  const stick = {
    x: x - STICK_REACH,
    y: y + from,
    width: width * (upright ? 1 : 0.4) + STICK_REACH,
    height: height - from + STICK_REACH
  }
  const small = Math.min(width, height) <= SMALL_SCREEN
  const size = small ? SMALL_JUMP : LARGE_JUMP
  const jump = {
    x: x + width - (size * 1.5 - 10),
    y: y + height - (small ? size + 20 : size * 1.75),
    width: size,
    height: size
  }
  return [
    { by: 'thumbstick', box: onScreen(stick, screen) },
    { by: 'jump_button', box: jump }
  ]
}

function cameras({ width, height, shape }: DevicePreset, turned: boolean): Rect[] {
  const device = { screen: { width, height }, turned: false, shape }
  return deviceFrame(device).front.map((part) =>
    // Turned counterclockwise, the top of the device is at the left.
    turned
      ? { x: part.y, y: width - part.x - part.width, width: part.height, height: part.width }
      : { x: part.x, y: part.y, width: part.width, height: part.height }
  )
}

/** The device of that name; a phone or tablet lies on its side unless it is held `upright`. */
export function robloxDevice(name: string, upright: boolean, touch: boolean): RobloxDevice {
  const preset = chosen.find((device) => device.name.toLowerCase() === name.toLowerCase())
  if (!preset)
    throw new Error(`There is no device "${name}". There are: ${PREVIEW_DEVICES.join(', ')}`)
  const { shape } = preset
  const held = TOUCHED.has(shape)
  const wide = preset.width > preset.height
  const turned = held && !upright && !wide
  const screen = turned
    ? { width: preset.height, height: preset.width }
    : { width: preset.width, height: preset.height }
  const camera = cameras(preset, turned)
  let row = 0
  for (const box of camera) row = Math.max(row, turned ? box.x + box.width : box.y + box.height)
  const edges = EDGES[shape] ?? { ...NO_EDGES, top: row }
  const left = turned ? edges.top : 0
  const top = (turned ? 0 : edges.top) + TOP_BAR
  const safe = {
    x: left,
    y: top,
    width: screen.width - left - (turned && edges.bothEnds ? edges.top : 0),
    height: screen.height - top - (turned ? edges.bottomTurned : edges.bottom)
  }
  return {
    name: preset.name,
    screen,
    radius: held ? deviceFrame({ screen: preset, turned: false, shape }).radius : 0,
    safe,
    covered: [
      ...camera.map((box) => ({ by: 'camera' as const, box: onScreen(box, screen) })),
      { by: 'top_bar', box: { x: 0, y: top - TOP_BAR, width: screen.width, height: TOP_BAR } },
      ...(held && touch ? touchControls(safe, screen) : [])
    ]
  }
}
