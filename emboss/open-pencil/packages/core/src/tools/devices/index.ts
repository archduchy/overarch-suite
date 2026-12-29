import { omitBy } from 'es-toolkit/object'

import type { SceneGraph, SceneNode } from '@open-pencil/scene-graph'
import { colorToHex8, tryParseColor } from '@open-pencil/scene-graph/color'
import type { Color } from '@open-pencil/scene-graph/primitives'
import type { DeviceRotation, PrototypeDevice } from '@open-pencil/scene-graph/prototype'

import { DEVICE_GROUPS, deviceName, devicePreset } from '#core/prototype/device'

import { DEVICE_NAMES, type DeviceSpec } from './schema'

/** The device a spec asks for; throws for one that names none. */
function deviceFrom(spec: DeviceSpec): PrototypeDevice | null {
  if (!spec) return null
  const { preset: name, width, height, turned } = spec
  const rotation: DeviceRotation = turned ? 'CCW_90' : 'NONE'
  if (name === undefined) {
    if (!width || !height) throw new Error('device needs a preset, or a width and a height')
    return { type: 'CUSTOM', size: { width, height }, rotation }
  }
  if (width !== undefined || height !== undefined)
    throw new Error('device takes a preset or a width and height, not both')
  if (name === 'PRESENTATION') return { type: 'PRESENTATION', rotation: 'NONE' }
  const preset =
    devicePreset(name) ??
    DEVICE_GROUPS.flatMap(({ presets }) => presets).find(
      (one) => one.name.toLowerCase() === name.toLowerCase()
    )
  if (!preset)
    throw new Error(`No device is called "${name}"; use one of: ${DEVICE_NAMES.join(', ')}`)
  const { id, width: across, height: down } = preset
  const size = { width: across, height: down }
  return { type: 'PRESET', size, presetIdentifier: id, rotation }
}

/** The settings `set_prototype_frames` takes for the page itself. */
interface PageSpec {
  device?: DeviceSpec
  background?: string | null
}

/** The color a name asks for; throws for one that is no color. */
function colorFrom(graph: SceneGraph, name: string): Color {
  const color = tryParseColor(name, graph.documentColorSpace)
  if (!color) throw new Error(`background is no color: "${name}"; use one such as #1E1E1E`)
  return color
}

/**
 * What a call changes on the page: its device, the color around it, both or nothing; throws when
 * the call sets nothing at all, or has settings for layers without naming any.
 */
export function pageChanges(
  graph: SceneGraph,
  { device, background }: PageSpec,
  layers: readonly string[],
  forLayers: readonly unknown[]
): Partial<Pick<SceneNode, 'prototypeDevice' | 'prototypeBackground'>>[] {
  const setsPage = device !== undefined || background !== undefined
  const setsLayers = forLayers.some((setting) => setting !== undefined)
  if (layers.length === 0 && (setsLayers || !setsPage))
    throw new Error('layers must name the frames or layers to set')
  const changes: ReturnType<typeof pageChanges> = []
  if (device !== undefined) changes.push({ prototypeDevice: deviceFrom(device) })
  if (background !== undefined)
    changes.push({ prototypeBackground: background === null ? null : colorFrom(graph, background) })
  return changes
}

/** What a page's prototypes play on and before, as `set_prototype_frames` takes it. */
export function pageOutline(page: SceneNode | undefined) {
  const { prototypeDevice: device, prototypeBackground: background } = page ?? {}
  return omitBy(
    {
      device: device ? deviceOutline(device) : undefined,
      background: background ? colorToHex8(background) : undefined
    },
    (value) => value === undefined
  )
}

/** A page's device, as `set_prototype_frames` takes one. */
function deviceOutline(device: PrototypeDevice) {
  if (device.type === 'PRESENTATION') return { preset: device.type }
  const turned = device.rotation === 'NONE' ? {} : { turned: true }
  if (device.type === 'CUSTOM') return { ...device.size, ...turned }
  return { preset: deviceName(device), ...turned }
}
