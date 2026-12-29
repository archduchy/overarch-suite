import type { Rect, Size } from '@open-pencil/scene-graph/primitives'
import { MAX_DEVICE_SIDE, type PrototypeDevice } from '@open-pencil/scene-graph/prototype'

import { devicePreset, deviceShape, type DeviceShape } from './presets'

/** The device a prototype plays on, as it is held. */
export interface PlayedDevice {
  /** The size of its screen as it is held, which is what shows of a prototype at a time. */
  screen: Size
  /** Whether it lies on its side, turned counterclockwise. */
  turned: boolean
  shape: DeviceShape
}

/** A piece of a device: a box with round corners, from the top left corner of the screen. */
export interface DevicePart extends Rect {
  radius: number
  tone: 'rim' | 'body' | 'key' | 'metal' | 'lens'
}

/** What a device looks like standing upright. */
export interface DeviceFrame {
  /** How round the corners of its screen are. */
  radius: number
  /** What is drawn behind the screen, the first at the bottom. */
  back: DevicePart[]
  /** What covers part of the screen, as a camera does. */
  front: DevicePart[]
}

/** How far a device reaches past each side of its screen. */
export interface DeviceInsets {
  left: number
  top: number
  right: number
  bottom: number
}

/** The shapes that make sense on their side. The others get a plain edge there. */
const TURNING: ReadonlySet<DeviceShape> = new Set([
  'pill-phone',
  'notch-phone',
  'hole-phone',
  'button-phone',
  'tablet'
])

/** Whether a device can be held on its side. */
export function deviceTurns(device: PrototypeDevice): boolean {
  return device.type === 'CUSTOM' || TURNING.has(deviceShape(device))
}

/** A side nothing goes wrong drawing, whatever was stored, or undefined for none. */
function side(value: number | undefined): number | undefined {
  if (value === undefined || !Number.isFinite(value) || value <= 0) return undefined
  return Math.min(MAX_DEVICE_SIDE, Math.max(1, value))
}

/** The device a page's setting plays on; null for none, for Presentation, and without a size. */
export function playedDevice(device: PrototypeDevice | null | undefined): PlayedDevice | null {
  if (!device || device.type === 'PRESENTATION') return null
  const preset = device.type === 'PRESET' ? devicePreset(device.presetIdentifier) : undefined
  const size = device.size ?? preset
  const width = side(size?.width)
  const height = side(size?.height)
  if (!width || !height) return null
  const shape = deviceShape(device)
  if (device.rotation !== 'CCW_90') return { screen: { width, height }, turned: false, shape }
  return {
    screen: { width: height, height: width },
    turned: true,
    shape: TURNING.has(shape) ? shape : 'plain'
  }
}

/** A device's screen as it stands upright. */
export function uprightScreen({ screen, turned }: PlayedDevice): Size {
  return turned ? { width: screen.height, height: screen.width } : screen
}

/** The edge around a screen: its rim, with its body in it. */
function edge(
  { width, height }: Size,
  across: number,
  down: number,
  radius: number,
  rim: number
): DevicePart[] {
  const box = (by: number, tone: DevicePart['tone']): DevicePart => ({
    x: by - across,
    y: by - down,
    width: width + 2 * (across - by),
    height: height + 2 * (down - by),
    radius: Math.max(0, radius - by),
    tone
  })
  return [box(0, 'rim'), box(rim, 'body')]
}

/** The keys on a phone's sides, a third of each sticking out from under its edge. */
function phoneKeys({ width, height }: Size, across: number, unit: number): DevicePart[] {
  const thick = unit * 0.03
  const key = (x: number, y: number, long: number): DevicePart => ({
    x,
    y: height * y,
    width: thick,
    height: height * long,
    radius: thick / 3,
    tone: 'key'
  })
  const left = -across - thick / 3
  const right = width + across - (thick * 2) / 3
  return [key(left, 0.2, 0.07), key(left, 0.29, 0.07), key(right, 0.24, 0.11)]
}

/** A round part of `size` across, its middle at a point. */
function dot(x: number, y: number, size: number, tone: DevicePart['tone']): DevicePart {
  return { x: x - size / 2, y: y - size / 2, width: size, height: size, radius: size / 2, tone }
}

function phoneFront(shape: DeviceShape, { width }: Size, unit: number, across: number) {
  const middle = width / 2
  if (shape === 'hole-phone') return [dot(middle, unit * 0.055, unit * 0.05, 'body')]
  if (shape === 'notch-phone') {
    const wide = unit * 0.42
    const deep = unit * 0.082
    // From inside the edge above, so only its lower corners show.
    const top = across / 2
    const box = { x: middle - wide / 2, y: -top, width: wide, height: deep + top }
    return [{ ...box, radius: unit * 0.045, tone: 'body' as const }]
  }
  const wide = unit * 0.31
  const high = unit * 0.092
  const pill = { x: middle - wide / 2, y: unit * 0.028, width: wide, height: high }
  return [{ ...pill, radius: high / 2, tone: 'body' as const }]
}

function buttonPhone(screen: Size, unit: number): DeviceFrame {
  const across = unit * 0.05
  const down = unit * 0.26
  const middle = screen.width / 2
  const slot = { x: middle - unit * 0.08, y: -down / 2, width: unit * 0.16, height: unit * 0.02 }
  return {
    radius: 0,
    back: [
      ...phoneKeys(screen, across, unit),
      ...edge(screen, across, down, unit * 0.15, unit * 0.01),
      { ...slot, radius: unit * 0.01, tone: 'key' },
      dot(middle, screen.height + down / 2, unit * 0.16, 'rim'),
      dot(middle, screen.height + down / 2, unit * 0.14, 'body')
    ],
    front: []
  }
}

function watch(screen: Size, unit: number): DeviceFrame {
  const across = unit * 0.09
  const right = screen.width + across - unit * 0.03
  const crown = { x: right, y: screen.height * 0.2, width: unit * 0.08, height: unit * 0.2 }
  const button = { x: right, y: screen.height * 0.55, width: unit * 0.05, height: unit * 0.28 }
  return {
    radius: unit * 0.22,
    back: [
      { ...crown, radius: unit * 0.025, tone: 'metal' },
      { ...button, radius: unit * 0.02, tone: 'key' },
      ...edge(screen, across, across, unit * 0.31, unit * 0.015)
    ],
    front: []
  }
}

function laptop(screen: Size, unit: number): DeviceFrame {
  const around = unit * 0.03
  const { width, height } = screen
  const base = { x: -width * 0.09, y: height + around, width: width * 1.18, height: unit * 0.035 }
  const lip = { x: width * 0.42, y: base.y, width: width * 0.16, height: unit * 0.012 }
  return {
    radius: unit * 0.012,
    back: [
      ...edge(screen, around, around, unit * 0.035, unit * 0.004),
      { ...base, radius: unit * 0.016, tone: 'metal' },
      { ...lip, radius: unit * 0.006, tone: 'key' },
      dot(width / 2, -around / 2, unit * 0.008, 'lens')
    ],
    front: []
  }
}

function monitor(screen: Size, unit: number): DeviceFrame {
  const around = unit * 0.025
  const { width, height } = screen
  const neck = { x: width * 0.43, y: height, width: width * 0.14, height: unit * 0.17 }
  const foot = {
    x: width * 0.34,
    y: height + unit * 0.16,
    width: width * 0.32,
    height: unit * 0.02
  }
  return {
    radius: 0,
    back: [
      { ...neck, radius: 0, tone: 'key' },
      { ...foot, radius: unit * 0.01, tone: 'metal' },
      ...edge(screen, around, around, unit * 0.02, unit * 0.004)
    ],
    front: []
  }
}

/** Draws up a device around its upright screen, its measures by the screen's shorter side. */
export function deviceFrame(device: PlayedDevice): DeviceFrame {
  const screen = uprightScreen(device)
  const unit = Math.min(screen.width, screen.height)
  const { shape } = device
  switch (shape) {
    case 'button-phone':
      return buttonPhone(screen, unit)
    case 'watch':
      return watch(screen, unit)
    case 'laptop':
      return laptop(screen, unit)
    case 'monitor':
      return monitor(screen, unit)
    case 'tablet': {
      const around = unit * 0.045
      return {
        radius: unit * 0.025,
        back: [
          ...edge(screen, around, around, unit * 0.065, unit * 0.005),
          dot(screen.width / 2, -around / 2, unit * 0.014, 'lens')
        ],
        front: []
      }
    }
    case 'plain': {
      const around = unit * 0.02
      return { radius: 0, back: edge(screen, around, around, around, around / 3), front: [] }
    }
    default: {
      const around = unit * 0.035
      const radius = unit * (shape === 'hole-phone' ? 0.08 : 0.13)
      return {
        radius,
        back: [
          ...phoneKeys(screen, around, unit),
          ...edge(screen, around, around, radius + around, unit * 0.01)
        ],
        front: phoneFront(shape, screen, unit, around)
      }
    }
  }
}

/** How far a device reaches past its screen, as it is held. */
export function deviceInsets(device: PlayedDevice): DeviceInsets {
  const { width, height } = uprightScreen(device)
  const { back } = deviceFrame(device)
  let left = 0
  let top = 0
  let right = 0
  let bottom = 0
  for (const part of back) {
    left = Math.max(left, -part.x)
    top = Math.max(top, -part.y)
    right = Math.max(right, part.x + part.width - width)
    bottom = Math.max(bottom, part.y + part.height - height)
  }
  if (!device.turned) return { left, top, right, bottom }
  return { left: top, top: right, right: bottom, bottom: left }
}
