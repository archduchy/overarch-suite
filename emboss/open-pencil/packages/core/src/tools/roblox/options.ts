import { omit, omitBy } from 'es-toolkit/object'
import * as v from 'valibot'

import type { SceneNode } from '@open-pencil/scene-graph'
import type { RobloxSettings } from '@open-pencil/scene-graph/plugin-data'

import { applyLayerChanges } from '#core/figma-api/accessors/utils'
import { graphOf } from '#core/figma-api/graph'
import { plainText, robloxText, textSizeOf } from '#core/io/formats/roblox/fitting'
import { robloxFont } from '#core/io/formats/roblox/fonts'
import { TALLEST_TEXT } from '#core/io/formats/roblox/fonts/wrap'
import { robloxSettings, withRobloxSettings } from '#core/io/formats/roblox/settings'
import { defineTool, layoutLength, nodeNotFound } from '#core/tools/schema'

const partSchema = v.pipe(v.number(), v.minValue(0), v.maxValue(1))
const textSizeSchema = v.pipe(v.number(), v.minValue(1), v.maxValue(TALLEST_TEXT))

const optionsSchema = v.strictObject({
  sizes: v.nullish(
    v.pipe(
      v.picklist(['scale', 'offset']),
      v.description(
        'Place and size it, and all it holds, by shares of its parent (default) or by whole pixels'
      )
    )
  ),
  anchor: v.nullish(
    v.pipe(
      v.strictTuple([partSchema, partSchema]),
      v.description('AnchorPoint, 0 to 1 across and down; for the whole screen also its Position')
    )
  ),
  keep_ratio: v.nullish(
    v.pipe(v.boolean(), v.description('Add a UIAspectRatioConstraint with its proportions'))
  ),
  ui_scale: v.nullish(
    v.pipe(
      v.number(),
      v.minValue(0.01),
      v.maxValue(100),
      v.description('Add a UIScale of this value; it looks as large as before')
    )
  ),
  slice: v.nullish(
    v.pipe(
      v.strictObject({
        left: layoutLength('From the left'),
        top: layoutLength('From the top'),
        right: layoutLength('From the right'),
        bottom: layoutLength('From the bottom')
      }),
      v.description('Make its own look a nine-slice picture, cut this many pixels from each side')
    )
  ),
  button: v.nullish(v.pipe(v.boolean(), v.description('Make it a TextButton or ImageButton'))),
  text: v.nullish(
    v.pipe(
      v.picklist(['lines', 'shrink', 'fixed']),
      v.description(
        'Text layers: lines keeps the design’s own line breaks (default, except for text from import_roblox_screen that Roblox wraps or fits, which stays so); shrink lets Roblox break the lines and shrink them to fit the box, with TextScaled and a UITextSizeConstraint; fixed lets Roblox break them at one TextSize. shrink and fixed also set the design’s lines as Roblox breaks them'
      )
    )
  ),
  least_text: v.nullish(
    v.pipe(textSizeSchema, v.description('Smallest TextSize for shrink; 9 by default'))
  ),
  most_text: v.nullish(
    v.pipe(textSizeSchema, v.description('Largest TextSize for shrink; the text’s own by default'))
  )
})

type Options = v.InferOutput<typeof optionsSchema>

/** The settings a call names: undefined leaves one as it is, and null takes it away. */
function settingsAfter(before: RobloxSettings, options: Options): RobloxSettings {
  const chosen = {
    sizes: options.sizes,
    anchor: options.anchor,
    keepsRatio: options.keep_ratio,
    uiScale: options.ui_scale,
    slice: options.slice,
    button: options.button,
    text: options.text,
    leastText: options.least_text,
    mostText: options.most_text
  }
  const kept = { ...before, ...omitBy(chosen, (value) => value === undefined) }
  const settings = omitBy(kept, (value) => value === null || value === false) as RobloxSettings
  // The limits are of text that shrinks, and go with it.
  return settings.text === 'shrink' ? settings : omit(settings, ['leastText', 'mostText'])
}

/** Settings as the tool takes them. */
const optionsOf = ({ keepsRatio, uiScale, leastText, mostText, ...same }: RobloxSettings) =>
  omitBy(
    {
      ...same,
      keep_ratio: keepsRatio,
      ui_scale: uiScale,
      least_text: leastText,
      most_text: mostText
    },
    (value) => value === undefined
  )

/** Why a layer cannot have the options it is given, or null. */
function refusal(node: SceneNode, options: Options, after: RobloxSettings): string | null {
  const { slice } = options
  const about = `${node.name} (${node.id})`
  const textOptions = [options.text, options.least_text, options.most_text]
  if (node.type !== 'TEXT' && textOptions.some((option) => option !== undefined && option !== null))
    return `${about} is no text layer, so it takes no text, least_text, or most_text`
  if (after.text !== 'shrink' && (options.least_text ?? options.most_text))
    return `least_text and most_text need text: "shrink" on ${about}`
  if ((after.leastText ?? 1) > (after.mostText ?? TALLEST_TEXT))
    return `${about} would have a least_text above its most_text`
  if (options.button && node.scrollDirection !== 'NONE')
    return `${about} scrolls, and a ScrollingFrame cannot be a button`
  if (!slice) return null
  if (node.type === 'TEXT') return `${about} is text, which cannot be sliced`
  if (slice.left + slice.right >= node.width || slice.top + slice.bottom >= node.height)
    return `The slice leaves no middle in ${about}, which is ${node.width} by ${node.height}`
  return null
}

const TEXT_OPTIONS = ['text', 'least_text', 'most_text'] as const

/** What the options change on the layer itself. */
function layerChanges(node: SceneNode, options: Options, after: RobloxSettings) {
  const settings = { ...after }
  // A second call shrinks from the size the text had before the first.
  if (settings.text === 'shrink') settings.mostText ??= Math.min(TALLEST_TEXT, textSizeOf(node))
  const changes: Partial<SceneNode> = { pluginData: withRobloxSettings(node, settings) }
  if (node.type !== 'TEXT' || TEXT_OPTIONS.every((name) => options[name] === undefined))
    return changes
  const whole = { ...node, ...changes, ...plainText(node) }
  const fits = settings.text === 'shrink' || settings.text === 'fixed'
  return { ...changes, ...(fits ? robloxText(whole) : plainText(node)) }
}

export const setRobloxOptions = defineTool({
  name: 'set_roblox_options',
  description:
    'Choose how layers are written for Roblox by export_file and export_roblox_script: pixels instead of shares, anchor, proportions, UIScale, nine-slice, button, and text that shrinks to fit. null takes a choice back, and ids alone reads the choices. Needs no choice: auto layouts become UIListLayout, grids and wrapped rows of equal boxes UIGridLayout, and frames that scroll (set_prototype_frames) ScrollingFrame.',
  execution: { kind: 'sync', mutation: 'document' },
  input: v.strictObject({
    ids: v.pipe(v.array(v.string()), v.minLength(1), v.description('Layer IDs')),
    ...optionsSchema.entries
  }),
  execute: (figma, { ids, ...options }) => {
    const graph = graphOf(figma)
    const nodes: SceneNode[] = []
    for (const id of ids) {
      const node = graph.getNode(id)
      if (!node) return nodeNotFound(id)
      const refused = refusal(node, options, settingsAfter(robloxSettings(node), options))
      if (refused) return { error: refused }
      nodes.push(node)
    }
    const reads = Object.values(options).every((option) => option === undefined)
    if (!reads)
      for (const node of nodes) {
        const after = settingsAfter(robloxSettings(node), options)
        applyLayerChanges(graph, node.id, layerChanges(node, options, after), figma.groupFitOptions)
      }
    return {
      layers: nodes.map(({ id }) => {
        const node = graph.getNode(id)
        if (!node) return nodeNotFound(id)
        const fits = node.type === 'TEXT' && (robloxSettings(node).text ?? 'lines') !== 'lines'
        const font = robloxFont(node.fontFamily, node.fontWeight, node.italic)
        return {
          id,
          name: node.name,
          options: optionsOf(robloxSettings(node)),
          ...(fits && { text_size: Math.round(textSizeOf(node)) }),
          ...(fits && font.replaces !== null && { roblox_font: font.family })
        }
      })
    }
  }
})
