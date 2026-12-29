import { isEqual } from 'es-toolkit/predicate'
import * as v from 'valibot'

import type { SceneNode } from '@open-pencil/scene-graph'
import { vectorSchema } from '@open-pencil/scene-graph/primitives'
import {
  DEVICE_ROTATIONS,
  MAX_DEVICE_SIDE,
  PROTOTYPE_DEVICE_TYPES,
  prototypeDeviceSchema,
  type PrototypeDevice
} from '@open-pencil/scene-graph/prototype'

/** A page's `prototypeDevice` record. Figma may add names and leave fields out. */
const recordSchema = v.looseObject({
  type: v.optional(v.string()),
  size: v.optional(v.object({ x: v.number(), y: v.number() })),
  presetIdentifier: v.optional(v.string()),
  rotation: v.optional(v.string())
})

/** The record as this app writes one back unread, which holds nothing a file cannot. */
const savedSchema = v.object({
  type: v.optional(v.picklist(['NONE', ...PROTOTYPE_DEVICE_TYPES])),
  size: v.optional(vectorSchema),
  presetIdentifier: v.optional(v.string()),
  rotation: v.optional(v.picklist(DEVICE_ROTATIONS)),
  device: v.optional(v.picklist(['BROWSER', 'IOS_SIMULATOR']))
})
type SavedDevice = v.InferOutput<typeof savedSchema>

/** Whether a preset is one of this app's own, which Figma does not list. */
const isOwnPreset = (identifier: string) => /^[a-z]/.test(identifier)

/** A side as a device can have it, or undefined for one that says nothing. */
function sideOf(value: number): number | undefined {
  return Number.isFinite(value) && value > 0
    ? Math.min(MAX_DEVICE_SIDE, Math.max(1, value))
    : undefined
}

/** The device a page's record names; null for none, and for one that cannot be read. */
export function importPrototypeDevice(value: unknown): PrototypeDevice | null {
  const read = v.safeParse(recordSchema, value)
  if (!read.success) return null
  const { type: kind, size, presetIdentifier, rotation } = read.output
  const type = PROTOTYPE_DEVICE_TYPES.find((name) => name === kind)
  if (!type) return null
  const width = size && sideOf(size.x)
  const height = size && sideOf(size.y)
  // One of this app's own is saved as a custom size, which Figma can show.
  const own = type === 'CUSTOM' && !!presetIdentifier && isOwnPreset(presetIdentifier)
  const device: PrototypeDevice = {
    type: own ? 'PRESET' : type,
    rotation: DEVICE_ROTATIONS.find((name) => name === rotation) ?? 'NONE'
  }
  if (width && height) device.size = { width, height }
  if (presetIdentifier) device.presetIdentifier = presetIdentifier
  return v.is(prototypeDeviceSchema, device) ? device : null
}

/** The record a page's device is saved as. */
export function exportPrototypeDevice(device: PrototypeDevice): SavedDevice {
  const { type, size, presetIdentifier, rotation } = device
  const own = type === 'PRESET' && !!presetIdentifier && isOwnPreset(presetIdentifier)
  const record: SavedDevice = { type: own ? 'CUSTOM' : type, rotation }
  if (size) record.size = { x: size.width, y: size.height }
  if (presetIdentifier) record.presetIdentifier = presetIdentifier
  return record
}

/**
 * The record a page's device is saved in: the one its file had while that still says the same, so
 * what the app does not read of it stays.
 */
export function savedPrototypeDevice({
  prototypeDevice,
  source
}: Pick<SceneNode, 'prototypeDevice' | 'source'>) {
  const saved = v.safeParse(savedSchema, source.fig.rawNodeFields.prototypeDevice)
  if (saved.success && isEqual(importPrototypeDevice(saved.output), prototypeDevice))
    return saved.output
  return prototypeDevice ? exportPrototypeDevice(prototypeDevice) : undefined
}
