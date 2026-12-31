import { uniq } from 'es-toolkit/array'

import type { CanvasKit } from '@open-pencil/canvaskit'
import type { SceneGraph } from '@open-pencil/scene-graph'
import { motionTimeline, timelineFrame } from '@open-pencil/scene-graph/motion'
import { appendAll } from '@open-pencil/std/arrays'

import { resolvePlayState } from '#core/editor/play/states'
import { screenItem } from '#core/io/formats/roblox/file/model'
import { childSteps } from '#core/io/formats/roblox/luau/tree'
import { convertScreen, type RobloxScreen } from '#core/io/formats/roblox/screen'
import type { RobloxExportOptions } from '#core/io/formats/roblox/types'

import { stateDifferences } from './differences'
import { nearestEasing } from './easing'
import { movementsOf } from './movement'
import { filedObjects, objectsOf, type FiledObject } from './objects'
import { motionScript, type ScriptedButton } from './script'
import { BUTTON_STATES, buttonLayers, type ButtonLayer, type ButtonState } from './states'

export interface ScreenMotion {
  /** Null where nothing in the screen moves or answers the pointer. */
  script: string | null
  buttons: { id: string; name: string; states: ButtonState[] }[]
  movements: { id: string; name: string }[]
  /** What of the design's states and movements the script does not do. */
  left: string[]
}

interface Drawn {
  screen: RobloxScreen
  objects: FiledObject[]
}

const drawn = (screen: RobloxScreen): Drawn => ({
  screen,
  objects: filedObjects(screen.root, screenItem(screen.root, {}))
})

/** Whether two exports drew the same picture. */
function samePictures(a: RobloxScreen, b: RobloxScreen) {
  const bytesOf = ({ pictures }: RobloxScreen, wanted: string) =>
    pictures.find(({ name }) => name === wanted)?.bytes
  return (first: string, second: string) => {
    const [one, other] = [bytesOf(a, first), bytesOf(b, second)]
    return (
      one !== undefined &&
      one.length === other?.length &&
      one.every((byte, index) => byte === other[index])
    )
  }
}

/** The object of a button that the pointer meets: a real button, else its largest. */
function pressed(objects: readonly FiledObject[]): FiledObject {
  const area = ({ object }: FiledObject) => object.box.width * object.box.height
  return (
    objects.find(({ object }) => object.className.endsWith('Button')) ??
    objects.reduce((most, each) => (area(each) > area(most) ? each : most))
  )
}

const EASED_ENOUGH = 0.1

class ButtonScripts {
  readonly buttons: ScriptedButton[] = []
  readonly named: ScreenMotion['buttons'] = []
  readonly left: string[] = []
  constructor(
    private readonly rest: Drawn,
    private readonly states: ReadonlyMap<ButtonState, Drawn>
  ) {}

  add({ node, states, duration, easing }: ButtonLayer): void {
    const own = objectsOf(this.rest.objects, node.id)
    if (own.length === 0) {
      this.left.push(`${node.name}: it is part of a picture, so its looks cannot change`)
      return
    }
    const nearest = nearestEasing(easing, duration)
    if (duration > 0 && nearest.off > EASED_ENOUGH)
      this.left.push(`${node.name}: its easing is only close to ${nearest.easing.style}`)
    const button: ScriptedButton = {
      steps: pressed(own).steps,
      duration,
      easing: nearest.easing,
      states: {},
      added: []
    }
    const items = own.map(({ item }) => item)
    const steps = own.map((each) => each.steps[each.steps.length - 1])
    for (const state of BUTTON_STATES) {
      const look = this.states.get(state)
      if (!states[state] || !look) continue
      const found = stateDifferences(
        items,
        objectsOf(look.objects, node.id).map(({ item }) => item),
        own[0].steps.slice(0, -1),
        [...steps, ...childSteps(items).slice(steps.length)],
        samePictures(this.rest.screen, look.screen)
      )
      for (const what of found.left) this.left.push(`${node.name}, ${state}: ${what}`)
      if (found.changed.length > 0) button.states[state] = found.changed
      appendAll(button.added, found.added)
    }
    const changing = Object.keys(button.states) as ButtonState[]
    if (changing.length === 0) return
    this.buttons.push(button)
    this.named.push({ id: node.id, name: node.name, states: changing })
  }
}

/** The looks of a screen's buttons and its movements as one LocalScript for the exported screen. */
export async function screenMotion(
  source: SceneGraph,
  nodeId: string,
  options: Pick<RobloxExportOptions, 'text' | 'background'> = {},
  canvasKit?: CanvasKit
): Promise<ScreenMotion> {
  const root = source.getNode(nodeId)
  if (!root) throw new Error('Choose a layer to export for Roblox')
  const convert = async (graph: SceneGraph) =>
    drawn(await convertScreen(graph, nodeId, { ...options, scale: 1 }, canvasKit))
  const rest = await convert(source)
  const layers = buttonLayers(source, root)
  const states = new Map<ButtonState, Drawn>()
  for (const state of BUTTON_STATES) {
    const shown = new Map(
      layers.flatMap(({ path, states: looks }) => {
        const look = looks[state]
        return look ? [[path, look] as const] : []
      })
    )
    if (shown.size > 0) states.set(state, await convert(resolvePlayState(source, nodeId, shown)))
  }
  const scripts = new ButtonScripts(rest, states)
  for (const layer of layers) scripts.add(layer)
  const moved = movementsOf(source, root, rest.objects)
  const timeline = motionTimeline(timelineFrame(source, root) ?? root)
  const { buttons, named, left } = scripts
  const { rows } = moved
  return {
    script:
      buttons.length > 0 || rows.length > 0
        ? motionScript(
            buttons,
            rows.length > 0
              ? {
                  rows,
                  duration: Math.max(timeline.duration, moved.end),
                  autoplay: timeline.autoplay,
                  loop: timeline.loop
                }
              : null
          )
        : null,
    buttons: named,
    movements: moved.layers,
    left: uniq([...left, ...moved.left])
  }
}
