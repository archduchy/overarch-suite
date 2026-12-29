import { omitBy } from 'es-toolkit/object'
import * as v from 'valibot'

import { generateId, type SceneGraph, type SceneNode } from '@open-pencil/scene-graph'
import { colorToHex8, parseColor } from '@open-pencil/scene-graph/color'
import {
  flowForLink,
  isScreen,
  nextFlowName,
  OVERLAY_POSITIONS,
  overlaySettings,
  pageFlows,
  pageScreens,
  placedLinks,
  POINTER_TRIGGERS,
  reachableScreens,
  SCROLL_BEHAVIORS,
  SCROLL_DIRECTIONS,
  type PrototypeInteraction,
  type PrototypeTrigger
} from '@open-pencil/scene-graph/prototype'

import { canInteract, canScroll } from '#core/editor/prototype'
import type { FigmaAPI } from '#core/figma-api'
import { applyLayerChanges } from '#core/figma-api/accessors/utils'
import { graphOf } from '#core/figma-api/graph'
import { keyCodesOf, keyNames } from '#core/prototype/keys'
import { pageChanges, pageOutline } from '#core/tools/devices'
import { backgroundSpecSchema, deviceSpecSchema } from '#core/tools/devices/schema'
import { defineTool, toolFailure } from '#core/tools/schema'

import { actionFrom, actionOutline, prototypeLayer } from './prototype/actions'
import { actionSchema } from './prototype/schema'

const secondsSchema = v.pipe(v.number(), v.finite(), v.minValue(0))

const interactionSchema = v.strictObject({
  trigger: v.optional(
    v.pipe(
      v.picklist([...POINTER_TRIGGERS, 'ON_KEY_DOWN', 'AFTER_TIMEOUT']),
      v.description('ON_CLICK if omitted; ON_HOVER and ON_PRESS undo themselves when they end')
    )
  ),
  keys: v.optional(
    v.pipe(
      v.array(v.string()),
      v.description('For ON_KEY_DOWN, pressed together, such as ["Ctrl", "K"] or ["Esc"]')
    )
  ),
  delay: v.optional(
    v.pipe(secondsSchema, v.description('Seconds, for AFTER_TIMEOUT and the MOUSE triggers'))
  ),
  actions: v.pipe(v.array(actionSchema), v.minLength(1))
})
type InteractionSpec = v.InferOutput<typeof interactionSchema>

function triggerFrom({ trigger = 'ON_CLICK', keys, delay }: InteractionSpec): PrototypeTrigger {
  if (trigger === 'ON_KEY_DOWN') {
    const keyCodes = keyCodesOf(keys ?? [])
    if (!keyCodes)
      throw new Error(
        `keys must name the keys ON_KEY_DOWN waits for, such as ["Enter"] or ["Ctrl", "K"]; ` +
          `got ${JSON.stringify(keys ?? [])}`
      )
    return { type: trigger, keyCodes }
  }
  if (keys) throw new Error(`keys is for the ON_KEY_DOWN trigger, not ${trigger}`)
  if (trigger === 'AFTER_TIMEOUT') return { type: trigger, delay: delay ?? 0 }
  if (delay === undefined) return { type: trigger }
  if (!trigger.startsWith('MOUSE_'))
    throw new Error(`delay is for AFTER_TIMEOUT and the MOUSE triggers, not ${trigger}`)
  return { type: trigger, delay }
}

function triggerOutline(trigger: PrototypeTrigger) {
  switch (trigger.type) {
    case 'ON_KEY_DOWN':
      return { trigger: trigger.type, keys: keyNames(trigger.keyCodes) }
    case 'OTHER':
      return { trigger: trigger.kind, notPlayed: true }
    default:
      return {
        trigger: trigger.type,
        ...(trigger.delay === undefined ? {} : { delay: trigger.delay })
      }
  }
}

/** A frame's settings that are not Figma's defaults, as `set_prototype_frames` takes them. */
function settingsOutline(node: SceneNode) {
  const { background, ...overlay } = overlaySettings(node)
  return omitBy(
    {
      scroll: node.scrollDirection === 'NONE' ? undefined : node.scrollDirection,
      whenParentScrolls: node.scrollBehavior === 'SCROLLS' ? undefined : node.scrollBehavior,
      overlay: node.overlaySettings
        ? { ...overlay, background: background && colorToHex8(background) }
        : undefined
    },
    (value) => value === undefined
  )
}

/** The page's layers, screens' contents included, components' inside instances too. */
function* layersOf(graph: SceneGraph, parentId: string): Generator<SceneNode> {
  for (const node of graph.getChildren(parentId)) {
    yield node
    yield* layersOf(graph, node.id)
  }
}

export const getPrototype = defineTool({
  name: 'get_prototype',
  documentKinds: ['design'],
  description:
    "Read the current page's prototype: the device it plays on and the color around it, its flows with the screens each reaches, every layer's " +
    'interactions (what triggers them and where they go), and frames that scroll, stay fixed, or ' +
    'have overlay settings. Defaults are left out. Use it before set_interactions or ' +
    'set_prototype_frames.',
  execution: { kind: 'sync', mutation: 'none' },
  input: v.strictObject({}),
  execute: (figma) => {
    const graph = graphOf(figma)
    const pageId = figma.currentPage.id
    const layers = [...layersOf(graph, pageId)]
    return {
      ...pageOutline(graph.getNode(pageId)),
      flows: pageFlows(graph, pageId).map(({ id, flowStart }) => ({
        frame: id,
        name: flowStart?.name ?? '',
        ...(flowStart?.description ? { description: flowStart.description } : {}),
        screens: [...reachableScreens(graph, id)]
      })),
      screens: pageScreens(graph, pageId).map(({ id, name }) => ({ id, name })),
      interactions: layers
        .filter((node) => node.interactions.length > 0)
        .map((node) => ({
          layer: node.id,
          name: node.name,
          interactions: node.interactions.map(({ trigger, actions }) => ({
            ...triggerOutline(trigger),
            actions: actions.map((action) => actionOutline(graph, action))
          }))
        })),
      frames: layers.flatMap((node) => {
        const settings = settingsOutline(node)
        return Object.keys(settings).length > 0
          ? [{ id: node.id, name: node.name, ...settings }]
          : []
      })
    }
  }
})

function write(figma: FigmaAPI, id: string, changes: Partial<SceneNode>): void {
  applyLayerChanges(graphOf(figma), id, changes, figma.groupFitOptions)
}

export const setInteractions = defineTool({
  name: 'set_interactions',
  documentKinds: ['design'],
  description:
    'Give layers prototype interactions, such as a button that navigates to another frame on a ' +
    'click, replacing the ones they have; add: true keeps those, and an empty list removes them. ' +
    'The first link from a screen no flow reaches starts a flow there, as in Figma. Actions can ' +
    'also set variables and modes while the prototype plays, and depend on conditions. Replacing ' +
    'drops actions get_prototype marks notPlayed, such as playing a video.',
  execution: { kind: 'sync', mutation: 'document' },
  input: v.strictObject({
    layers: v.pipe(v.array(v.string()), v.minLength(1), v.description('Layer IDs')),
    interactions: v.array(interactionSchema),
    add: v.optional(v.pipe(v.boolean(), v.description('Add to the interactions they have')))
  }),
  execute: (figma, { layers, interactions, add = false }) => {
    try {
      const graph = graphOf(figma)
      // Everything is read before anything is written, so a refused call changes nothing.
      const changes = layers.map((id) => {
        const node = prototypeLayer(graph, id)
        if (!canInteract(node))
          throw new Error(`${id} is a ${node.type}, which takes no interactions`)
        const made = interactions.map((spec): PrototypeInteraction => ({
          id: generateId(),
          trigger: triggerFrom(spec),
          actions: spec.actions.map((action) => actionFrom(graph, node, action))
        }))
        return { id, made, interactions: add ? [...node.interactions, ...made] : made }
      })
      const linked = changes.some(({ made }) =>
        made.some(({ actions }) => !placedLinks(actions).next().done)
      )
      const flow = linked ? flowForLink(graph, layers) : null
      if (flow) write(figma, flow.screenId, { flowStart: flow.flowStart })
      for (const change of changes) write(figma, change.id, { interactions: change.interactions })
      return { layers, ...(flow ? { flow: flow.screenId } : {}) }
    } catch (error) {
      return toolFailure(error)
    }
  }
})

export const setPrototypeFrames = defineTool({
  name: 'set_prototype_frames',
  documentKinds: ['design'],
  description:
    'Set how frames play in the prototype: whether a flow starts there, which way they scroll ' +
    'what reaches past them, whether a layer stays fixed while the frame holding it scrolls, and ' +
    'how they sit over the screen when opened as an overlay. device and background set what the ' +
    'whole page plays on and the color around it, and need no layers. Fields left out keep their values.',
  execution: { kind: 'sync', mutation: 'document' },
  input: v.strictObject({
    layers: v.optional(v.pipe(v.array(v.string()), v.description('Frame or layer IDs')), []),
    device: v.optional(deviceSpecSchema),
    background: v.optional(backgroundSpecSchema),
    flow: v.optional(
      v.pipe(
        v.nullable(
          v.strictObject({ name: v.optional(v.string()), description: v.optional(v.string()) })
        ),
        v.description('Start a flow at these top-level frames, or change it; null to remove it')
      )
    ),
    scroll: v.optional(v.picklist(SCROLL_DIRECTIONS)),
    whenParentScrolls: v.optional(v.picklist(SCROLL_BEHAVIORS)),
    overlay: v.optional(
      v.strictObject({
        position: v.optional(v.picklist(OVERLAY_POSITIONS)),
        closeOnClickOutside: v.optional(v.boolean()),
        background: v.optional(
          v.pipe(
            v.nullable(v.string()),
            v.description('Color over the screen behind it, such as #00000040; null for none')
          )
        )
      })
    )
  }),
  execute: (figma, { layers, flow, scroll, whenParentScrolls, overlay, ...forPage }) => {
    try {
      const graph = graphOf(figma)
      const forLayers = [flow, scroll, whenParentScrolls, overlay]
      const onPage = pageChanges(graph, forPage, layers, forLayers)
      const nodes = layers.map((id) => prototypeLayer(graph, id))
      const background =
        typeof overlay?.background === 'string'
          ? parseColor(overlay.background, graph.documentColorSpace)
          : overlay?.background
      for (const node of nodes) {
        const { id, name } = node
        if (flow !== undefined && !isScreen(graph, node))
          throw new Error(`flow is for top-level frames; ${id} (${name}) is not one`)
        if ((scroll || overlay) && !canScroll(node))
          throw new Error(`scroll and overlay are for frames; ${id} is a ${node.type}`)
      }
      for (const change of onPage) write(figma, figma.currentPage.id, change)
      for (const node of nodes) {
        if (flow === null) write(figma, node.id, { flowStart: null })
        else if (flow) {
          const current = node.flowStart ?? {
            name: nextFlowName(graph, figma.currentPage.id),
            description: ''
          }
          write(figma, node.id, { flowStart: { ...current, ...flow } })
        }
        if (scroll) write(figma, node.id, { scrollDirection: scroll })
        if (whenParentScrolls) write(figma, node.id, { scrollBehavior: whenParentScrolls })
        if (overlay)
          write(figma, node.id, {
            overlaySettings: {
              ...overlaySettings(node),
              ...overlay,
              background: background === undefined ? overlaySettings(node).background : background
            }
          })
      }
      return { layers }
    } catch (error) {
      return toolFailure(error)
    }
  }
})
