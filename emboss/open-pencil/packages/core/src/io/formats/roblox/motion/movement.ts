import { isEqual } from 'es-toolkit/predicate'

import type { SceneGraph, SceneNode } from '@open-pencil/scene-graph'
import {
  animatedLayer,
  keyframeEasing,
  layerMotionAt,
  layerMotionEnd,
  motionLayerIds,
  MOTION_SAMPLES_PER_SECOND,
  simplifiedSamples,
  type Keyframe,
  type MotionSample
} from '@open-pencil/scene-graph/motion'
import type { Vector } from '@open-pencil/scene-graph/primitives'

import { numberText } from '#core/io/formats/roblox/file/xml'
import { stepsLuau } from '#core/io/formats/roblox/luau/tree'

import { easingLuau, nearestEasing, type RobloxEasing } from './easing'
import { objectsOf, type FiledObject } from './objects'

/** What of an object a script moves. */
type Channel = 'x' | 'y' | 'turn' | 'scale' | 'show' | 'color'
const CHANNELS: readonly Channel[] = ['x', 'y', 'turn', 'scale', 'show', 'color']

/** A moment of a channel; `ease` leads to it from the one before, and null jumps at it. */
interface Key extends MotionSample {
  ease: RobloxEasing | null
}

const LINEAR: RobloxEasing = { style: 'Linear', direction: 'Out' }
/** How far an easing of Roblox may stray from the design's before the movement is sampled. */
const CLOSE_ENOUGH = 0.04

const CHANNELS_OF: Readonly<Record<string, readonly Channel[]>> = {
  'motion/translationX': ['x'],
  'motion/translationY': ['y'],
  'motion/translation': ['x', 'y'],
  'motion/rotation': ['turn'],
  'motion/scaleX': ['scale'],
  'motion/scaleY': ['scale'],
  'motion/scale': ['scale'],
  opacity: ['show']
}

/** The one plain colour a layer is filled with, by its place among the fills. */
function colorIndex(node: SceneNode): number {
  const shown = node.fills.filter(({ visible }) => visible)
  return shown.length === 1 && shown[0].type === 'SOLID' ? node.fills.indexOf(shown[0]) : -1
}

function channelsOf(node: SceneNode, address: string): readonly Channel[] {
  if (Object.hasOwn(CHANNELS_OF, address)) return CHANNELS_OF[address]
  const color = colorIndex(node)
  return color !== -1 && address === `fills/${color}/color` ? ['color'] : []
}

class LayerMovement {
  private readonly end: number
  constructor(
    private readonly graph: SceneGraph,
    private readonly node: SceneNode
  ) {
    this.end = layerMotionEnd(node)
  }

  private numbers(channel: Channel, time: number): number[] {
    const { node, graph } = this
    const { transform, fields } = animatedLayer(node, layerMotionAt(node, time, graph), time)
    if (channel === 'x') return [transform.x]
    if (channel === 'y') return [transform.y]
    if (channel === 'turn') return [transform.rotation]
    if (channel === 'scale') return [transform.scaleX, transform.scaleY]
    if (channel === 'show') {
      const own = node.opacity > 0 ? node.opacity : 1
      return [(fields.opacity ?? node.opacity) / own]
    }
    const { r, g, b } = (fields.fills ?? node.fills)[colorIndex(node)].color
    return [r, g, b]
  }

  private rest(channel: Channel): number[] {
    if (channel === 'scale') return [1, 1]
    if (channel !== 'color') return [channel === 'show' ? 1 : 0]
    const { r, g, b } = this.node.fills[colorIndex(this.node)].color
    return [r, g, b]
  }

  private eased(channel: Channel, keyframes: readonly Keyframe[]): Key[] | null {
    const keys: Key[] = []
    for (const [index, keyframe] of keyframes.entries()) {
      const { time } = keyframe
      const easing = keyframeEasing(this.graph, this.node.id, keyframe)
      const numbers = this.numbers(channel, time)
      const holds = easing.easing === 'HOLD'
      const length = index > 0 ? time - keyframes[index - 1].time : 0
      if (index === 0 || holds || length <= 0) {
        keys.push({ time, numbers, ease: null })
        continue
      }
      const nearest = nearestEasing(easing, length)
      if (nearest.off > CLOSE_ENOUGH) return null
      keys.push({ time, numbers, ease: nearest.easing })
    }
    return keys
  }

  private sampled(channel: Channel): Key[] {
    const count = Math.max(1, Math.ceil(this.end * MOTION_SAMPLES_PER_SECOND))
    const samples = Array.from({ length: count + 1 }, (_, index) => {
      const time = (index / count) * this.end
      return { time, numbers: this.numbers(channel, time) }
    })
    return simplifiedSamples(samples).map((sample) => ({ ...sample, ease: LINEAR }))
  }

  /** The keys of each channel that moves. */
  keys(): Map<Channel, Key[]> {
    const { node } = this
    const tracks = Object.entries(node.keyframeTracks).filter(
      ([, { keyframes }]) => keyframes.length > 0
    )
    const found = new Map<Channel, Key[]>()
    for (const channel of CHANNELS) {
      const own = tracks.filter(([address]) => channelsOf(node, address).includes(channel))
      const presets = node.motionPresets.length > 0
      if (own.length === 0 && !presets) continue
      if (channel === 'color' && colorIndex(node) === -1) continue
      const lone = own.length === 1 && !presets ? own[0][1].keyframes : null
      const keys = (lone && this.eased(channel, lone)) ?? this.sampled(channel)
      const rest = this.rest(channel)
      if (keys.every(({ numbers }) => isEqual(numbers, rest))) continue
      found.set(channel, keys)
    }
    return found
  }

  /** What moves that a script cannot do. */
  left(): string[] {
    const { node } = this
    return [
      ...Object.keys(node.keyframeTracks).filter(
        (address) => channelsOf(node, address).length === 0
      ),
      ...(node.motionPresets.some(({ kind }) => kind === 'text_stagger')
        ? ['letters one by one']
        : [])
    ]
  }
}

export interface Movements {
  /** The rows of the script's table, one for each object that moves. */
  rows: string[]
  layers: { id: string; name: string }[]
  /** Until the last of them stands still, in seconds. */
  end: number
  left: string[]
}

const evenly = (keys: readonly Key[]) =>
  keys.every(({ numbers: [across, down] }) => Math.abs(across - down) < 1e-3)

function keysLuau(channel: Channel, keys: readonly Key[]): string {
  const written = keys.map(({ time, numbers, ease }) => {
    const value =
      channel === 'color'
        ? `Color3.new(${numbers.map(numberText).join(', ')})`
        : numberText(numbers[0])
    return `{ ${numberText(time)}, ${value}${ease ? `, ${easingLuau(ease)}` : ''} }`
  })
  return `${channel} = { ${written.join(', ')} }`
}

/** How much of a `UDim2` one design pixel is, across and down: a share, or an offset. */
function pixelOf({ item, object }: FiledObject): { share: Vector; offset: Vector } {
  const none = { x: 0, y: 0 }
  const size = item.properties.Size
  if (size.type !== 'UDim2') return { share: none, offset: none }
  const { x, y } = size.value
  const { width, height } = object.box
  const scale = object.settings?.uiScale ?? 1
  return {
    share: { x: (x.scale * scale) / width, y: (y.scale * scale) / height },
    offset: { x: (x.offset * scale) / width, y: (y.offset * scale) / height }
  }
}

function rowLuau(filed: FiledObject, keys: ReadonlyMap<Channel, Key[]>): string {
  const { share, offset } = pixelOf(filed)
  const precise = (value: number) => String(Number(value.toPrecision(8)))
  const pixel = [share.x, offset.x, share.y, offset.y].map(precise).join(', ')
  const fields = [
    `steps = ${stepsLuau(filed.steps)}`,
    ...(keys.has('x') || keys.has('y') ? [`pixel = { ${pixel} }`] : []),
    ...[...keys].map(([channel, list]) => keysLuau(channel, list))
  ]
  return `\t{ ${fields.join(', ')} },`
}

/** The movements of the layers under `root`, for the objects they became. */
export function movementsOf(
  graph: SceneGraph,
  root: SceneNode,
  objects: readonly FiledObject[]
): Movements {
  const result: Movements = { rows: [], layers: [], end: 0, left: [] }
  for (const id of motionLayerIds(graph, root.id)) {
    const node = graph.getNode(id)
    if (!node) continue
    const movement = new LayerMovement(graph, node)
    for (const what of movement.left()) result.left.push(`${node.name}: ${what}`)
    const keys = movement.keys()
    const own = objectsOf(objects, id)
    if (keys.size > 0 && own.length === 0) {
      result.left.push(`${node.name}: it is part of a picture or has no object of its own`)
      continue
    }
    const scale = keys.get('scale')
    if (scale && !evenly(scale)) {
      keys.delete('scale')
      result.left.push(`${node.name}: it stretches more one way than the other`)
    }
    if (own.some(({ holder }) => holder?.object.list) && (keys.has('x') || keys.has('y'))) {
      keys.delete('x')
      keys.delete('y')
      result.left.push(`${node.name}: it moves, but a list or grid of Roblox holds its place`)
    }
    if (keys.size === 0) continue
    result.layers.push({ id, name: node.name })
    result.end = Math.max(result.end, layerMotionEnd(node))
    for (const filed of own) result.rows.push(rowLuau(filed, keys))
  }
  return result
}
