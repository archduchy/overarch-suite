import * as v from 'valibot'

import type { SceneGraph, VectorNetwork } from '@open-pencil/scene-graph'
import { smoothPath, vertexPlaces, type PathPoint } from '@open-pencil/scene-graph/drawing'
import {
  MAX_SIDE_WIDTH,
  WIDTH_PROFILE_STOPS,
  WIDTH_PROFILES,
  type PathWidth
} from '@open-pencil/scene-graph/stroke-widths'
import { mergeVectorNetworks } from '@open-pencil/scene-graph/vector-network'

import { BLACK } from '#core/constants'
import type { FigmaAPI } from '#core/figma-api'
import { graphOf } from '#core/figma-api/graph'
import { solidFill } from '#core/ink/layers'
import { drawInkLine, inkLayer, type Ink } from '#core/ink/lines'
import { savedLineProfiles, saveLineProfile } from '#core/ink/profiles'
import { drawingRenderer } from '#core/ink/renderer'
import {
  defineTool,
  layoutLength,
  layoutPosition,
  nodeSummary,
  ToolRefusedError
} from '#core/tools/schema'

import {
  changeableLayer,
  colorInput,
  degrees,
  drawingColor,
  drawingInputs,
  drawingParent,
  layerIdsSchema,
  MOST_POINTS,
  seedSchema,
  share
} from './schema'

const widthsSchema = v.pipe(
  v.array(
    v.strictObject({
      position: share('How far along the line'),
      width: v.optional(share('Part of the weight', 2 * MAX_SIDE_WIDTH)),
      left: v.optional(
        share('Part of the weight on the left of the way it is drawn', MAX_SIDE_WIDTH)
      ),
      right: v.optional(share('The same on its right', MAX_SIDE_WIDTH))
    })
  ),
  v.minLength(1),
  v.maxLength(100)
)

const inkSchema = v.strictObject({
  lines: v.optional(
    v.pipe(
      v.array(
        v.strictObject({
          points: v.pipe(
            v.array(
              v.strictObject({
                x: layoutPosition('X'),
                y: layoutPosition('Y'),
                width: v.optional(share('Part of the weight here; all points or none', 100)),
                corner: v.optional(v.pipe(v.boolean(), v.description('Turn sharply here')))
              })
            ),
            v.minLength(2),
            v.maxLength(500)
          ),
          closed: v.optional(v.boolean())
        })
      ),
      v.minLength(1),
      v.maxLength(300),
      v.description('New lines, one layer for all of them: smooth curves through their points')
    )
  ),
  ids: v.optional(
    v.pipe(
      layerIdsSchema,
      v.description(
        'Or layers to ink: paths and plain shapes on their own stroke, others with a line layer over them'
      )
    )
  ),
  weight: v.optional(layoutLength('Width of the line', 0.1), 4),
  color: v.optional(colorInput('Hex; black by default, or the layer’s own')),
  fill: v.optional(colorInput('Fills closed lines')),
  widths: v.optional(
    v.pipe(
      v.union([v.string(), widthsSchema]),
      v.description(
        `Widths along each line: ${WIDTH_PROFILES.join(', ')}, the name of a saved profile, or places of your own, each with width or left and right`
      )
    )
  ),
  save_profile: v.optional(
    v.pipe(v.string(), v.nonEmpty(), v.maxLength(80), v.description('Keep widths under this name'))
  ),
  light: v.optional(
    v.pipe(
      v.strictObject({
        from: v.optional(degrees('Clockwise from straight above; -45 is the top left'), -45),
        strength: v.optional(share('How much heavier the shadow side is'), 0.6),
        open: v.optional(share('How much of the lit side stays open'), 0)
      }),
      v.description('Heavy away from the light, thin or open towards it')
    )
  ),
  corners: v.optional(share('Extra weight at corners', 4), 0),
  taper: v.optional(
    v.pipe(
      v.strictObject({
        start: v.optional(share('Share of the line that thins out'), 0.2),
        end: v.optional(share('Share of the line that thins out'), 0.2)
      }),
      v.description('Pointed ends of open lines')
    )
  ),
  wobble: v.optional(
    v.pipe(
      v.strictObject({
        amount: layoutLength('How far the hand strays, in pixels'),
        size: v.optional(layoutLength('How long a stray lasts', 1), 40)
      }),
      v.description('An unsteady hand; a fill strays with its line')
    )
  ),
  seed: seedSchema,
  ...drawingInputs
})

type Input = v.InferOutput<typeof inkSchema>
type Widths = Exclude<Input['widths'], string | undefined>

function widthOf({ position, width, left, right }: Widths[number]): PathWidth {
  if (width !== undefined) return { position, ascent: width / 2, descent: width / 2 }
  if (left === undefined && right === undefined)
    throw new ToolRefusedError('Each place in widths needs width, or left and right')
  return { position, ascent: left ?? 0, descent: right ?? 0 }
}

function profileWidths(graph: SceneGraph, widths: Input['widths']): PathWidth[] {
  if (widths === undefined) return []
  if (typeof widths !== 'string') return widths.map(widthOf)
  const known = WIDTH_PROFILES.find((name) => name === widths.toUpperCase())
  if (known)
    return WIDTH_PROFILE_STOPS[known].map(({ position, width }) => ({
      position,
      ascent: width / 2,
      descent: width / 2
    }))
  const saved = savedLineProfiles(graph)
  const profile = saved.find(({ name }) => name === widths)
  if (profile) return profile.widths
  const names = saved.map(({ name }) => `"${name}"`).join(', ') || 'none'
  throw new ToolRefusedError(
    `No profile "${widths}". There are ${WIDTH_PROFILES.join(', ')}; saved in this document: ${names}`
  )
}

function drawnLines(lines: NonNullable<Input['lines']>): {
  network: VectorNetwork
  widths: PathWidth[]
} {
  if (lines.reduce((sum, { points }) => sum + points.length, 0) > MOST_POINTS)
    throw new ToolRefusedError(`At most ${MOST_POINTS} points in one call`)
  const given: { point: PathPoint; width: number }[] = []
  const network = mergeVectorNetworks(
    lines.map(({ points, closed }) => {
      for (const { x, y, width } of points)
        if (width !== undefined) given.push({ point: { x, y }, width })
      return smoothPath(points, closed)
    })
  )
  if (given.length === 0) return { network, widths: [] }
  const places = vertexPlaces(network)
  const widths = network.vertices.flatMap(({ x, y }, vertex): PathWidth[] => {
    const place = places.get(vertex)
    const at = given.find(({ point }) => point.x === x && point.y === y)
    return place && at ? [{ ...place, ascent: at.width / 2, descent: at.width / 2 }] : []
  })
  return { network, widths }
}

function inkOf(args: Input, widths: PathWidth[]): Ink {
  const { weight, light, corners, taper, wobble, seed } = args
  return {
    weight,
    ...(light && { light }),
    corners,
    ...(taper && { taper }),
    ...(wobble && { wobble: { ...wobble, seed } }),
    widths
  }
}

async function run(figma: FigmaAPI, args: Input) {
  const graph = graphOf(figma)
  if ((args.lines === undefined) === (args.ids === undefined))
    throw new ToolRefusedError('Give either lines or ids')
  const widths = profileWidths(graph, args.widths)
  const color = args.color === undefined ? null : drawingColor(figma, args.color)
  if (args.save_profile !== undefined) {
    if (widths.length === 0) throw new ToolRefusedError('save_profile keeps widths: give them too')
    saveLineProfile(graph, {
      name: args.save_profile,
      widths: widths.map(({ position, ascent, descent }) => ({ position, ascent, descent }))
    })
  }
  if (args.ids) {
    const nodes = args.ids.map((id) => changeableLayer(figma, id))
    const renderer = await drawingRenderer(figma, nodes)
    const ink = inkOf(args, widths)
    const inked = nodes.map((node) => inkLayer(graph, renderer, node, { ink, color }))
    return {
      results: inked.map(({ node: { id, name, type }, added }) => ({ id, name, type, added }))
    }
  }
  const parentId = drawingParent(figma, args.parent_id, 'draw_ink')
  const drawn = drawnLines(args.lines ?? [])
  const node = drawInkLine(graph, { parentId }, drawn.network, {
    ink: inkOf(args, drawn.widths.length > 0 ? drawn.widths : widths),
    color: color ?? BLACK,
    props: {
      name: args.name ?? 'Ink',
      fills: args.fill === undefined ? [] : [solidFill(drawingColor(figma, args.fill))]
    }
  })
  const made = figma.getNodeById(node.id)
  return made ? { results: [{ ...nodeSummary(made), added: true }] } : { results: [] }
}

export const drawInk = defineTool({
  name: 'draw_ink',
  description:
    'Draw ink lines that stay editable vectors: smooth curves through points, with widths that follow the light (heavy on the shadow side, thin or open on the lit one), corners, pointed ends, and an unsteady hand. Draws new lines, or inks the outline of layers already there. The same call always draws the same line.',
  execution: { kind: 'async', mutation: 'document' },
  input: inkSchema,
  execute: run
})
