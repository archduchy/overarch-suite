import * as v from 'valibot'

import { encodePNG } from '@open-pencil/pixels'
import type { SceneNode, VectorNetwork } from '@open-pencil/scene-graph'
import {
  fadingCoverage,
  halftoneDots,
  hatchLines,
  joinedShapes,
  marksIn,
  speedLines,
  tornNetwork
} from '@open-pencil/scene-graph/drawing'
import type { Color, Vector } from '@open-pencil/scene-graph/primitives'

import { offsetSource } from '#core/canvas/offset-path'
import { BLACK } from '#core/constants'
import type { FigmaAPI } from '#core/figma-api'
import { graphOf } from '#core/figma-api/graph'
import { storeImage } from '#core/figma-api/images'
import { putInside } from '#core/ink/inside'
import { addDrawing, besideLayer, drawnOn, redrawnShape, solidFill } from '#core/ink/layers'
import { drawingRenderer } from '#core/ink/renderer'
import { texture, TEXTURES, type TextureName } from '#core/ink/textures'
import { defineTool, layoutLength, nodeIdInputSchema, ToolRefusedError } from '#core/tools/schema'

import { changeableLayer, colorInput, degrees, drawingColor, seedSchema, share } from './schema'

const DRAWN = ['HALFTONE', 'HATCHING', 'CROSS_HATCHING', 'SPEED_LINES'] as const
type Drawn = (typeof DRAWN)[number]

/** The colour of paper under a torn edge. */
const PAPER_WHITE: Color = { r: 0.97, g: 0.96, b: 0.93, a: 1 }

/** The most marks one pattern draws, so a tiny size on a large shape cannot fill the document. */
const MOST_MARKS = 12_000

const PATTERN_NAMES: Record<Drawn, string> = {
  HALFTONE: 'Halftone',
  HATCHING: 'Hatching',
  CROSS_HATCHING: 'Cross hatching',
  SPEED_LINES: 'Speed lines'
}

const SIZES: Record<Input['pattern'], number> = {
  HALFTONE: 8,
  HATCHING: 8,
  CROSS_HATCHING: 9,
  SPEED_LINES: 24,
  SILK: 90,
  BRUSHED_METAL: 120,
  PAPER: 2,
  TORN_EDGE: 7
}

const inputSchema = v.strictObject({
  id: v.pipe(nodeIdInputSchema, v.description('A shape, path, or text')),
  pattern: v.pipe(
    v.picklist([...DRAWN, ...TEXTURES, 'TORN_EDGE']),
    v.description(
      'Halftone, hatching, and speed lines are vectors drawn inside the shape; silk, metal, and paper a seamless picture fill; a torn edge redraws the outline'
    )
  ),
  size: v.optional(
    layoutLength(
      'Pixels: from dot to dot or line to line, the width of a fold, the length of a scratch, the grain, how far a tear strays',
      0.5
    )
  ),
  color: v.optional(
    colorInput(
      'Hex: of the marks, of the material (by default the shape’s own fill), or of the paper under a tear'
    )
  ),
  strength: v.optional(
    share('How much the marks cover, or how strongly a material or a torn rim shows'),
    0.5
  ),
  fade: v.optional(
    v.pipe(
      v.strictObject({
        to: v.optional(degrees('Clockwise from up, where it goes; 180 is down'), 180),
        start: v.optional(share('Cover at the start'), 0),
        end: v.optional(share('Cover at the end'), 0.8)
      }),
      v.description('Halftone and hatching: cover that changes across the shape, for shading')
    )
  ),
  angle: v.optional(
    degrees('Turn of the dots or lines, clockwise; materials turn in quarter turns')
  ),
  focus: v.optional(
    v.pipe(
      v.strictObject({ x: share('Across'), y: share('Down') }),
      v.description('Speed lines: the place they point to; without it they run side by side')
    )
  ),
  clear: v.optional(share('Speed lines: how much stays free round the focus'), 0.6),
  sides: v.optional(
    v.pipe(
      v.array(v.picklist(['TOP', 'RIGHT', 'BOTTOM', 'LEFT'])),
      v.minLength(1),
      v.maxLength(4),
      v.description('Torn edge: only these sides')
    )
  ),
  seed: seedSchema
})

type Input = v.InferOutput<typeof inputSchema>

function drawnPattern(node: SceneNode, pattern: Drawn, args: Input): VectorNetwork {
  const { strength, fade, seed, focus, clear } = args
  const size = args.size ?? SIZES[pattern]
  const marks = marksIn(node, size)
  if (pattern !== 'SPEED_LINES' && marks > MOST_MARKS) {
    const least = Math.ceil(size * Math.sqrt(marks / MOST_MARKS) * 10) / 10
    throw new ToolRefusedError(`Too fine for this shape: size must be at least ${least}`)
  }
  if (pattern === 'SPEED_LINES')
    return speedLines(node, { size, weight: strength, focus, angle: args.angle ?? 90, clear, seed })
  const coverage = fade
    ? fadingCoverage(node, fade.to, fade.start, fade.end)
    : fadingCoverage(node, 0, strength, strength)
  if (pattern === 'HALFTONE')
    return halftoneDots(node, { size, angle: args.angle ?? 45, coverage, seed })
  const angle = args.angle ?? -45
  const lines = hatchLines(node, { size, angle, coverage, seed })
  if (pattern === 'HATCHING') return lines
  // The second layer of lines only comes where the first is already dark.
  const darker = (at: Vector) => Math.max(0, coverage(at) * 1.5 - 0.35)
  const crossing = hatchLines(node, {
    size,
    angle: angle + 78,
    coverage: fade ? darker : coverage,
    seed: seed + 50
  })
  return joinedShapes([lines, crossing])
}

function materialColor(figma: FigmaAPI, node: SceneNode, color: string | undefined): Color {
  if (color !== undefined) return drawingColor(figma, color)
  const own = node.fills.findLast((fill) => fill.visible && fill.type === 'SOLID')
  return own?.color ?? { r: 0.75, g: 0.76, b: 0.78, a: 1 }
}

function fillWithMaterial(figma: FigmaAPI, node: SceneNode, name: TextureName, args: Input): void {
  const graph = graphOf(figma)
  const { grid, scale } = texture(name, {
    size: args.size ?? SIZES[name],
    color: materialColor(figma, node, args.color),
    strength: args.strength * 2,
    seed: args.seed
  })
  const imageHash = storeImage(graph, encodePNG(grid))
  const imageRotation = ((Math.round((args.angle ?? 0) / 90) % 4) + 4) % 4
  graph.updateNode(node.id, {
    fills: [
      {
        type: 'IMAGE',
        color: BLACK,
        opacity: 1,
        visible: true,
        imageHash,
        imageScaleMode: 'TILE',
        scale,
        imageRotation: imageRotation * 90
      }
    ],
    ...(node.fillStyleId && { fillStyleId: null })
  })
}

async function tearEdge(figma: FigmaAPI, node: SceneNode, args: Input): Promise<SceneNode[]> {
  const graph = graphOf(figma)
  const source = offsetSource(await drawingRenderer(figma, [node]), graph, node)
  if (!source || source.regions.length === 0 || node.childIds.length > 0)
    throw new ToolRefusedError(`"${node.name}" has no closed outline of its own to tear`)
  const size = args.size ?? SIZES.TORN_EDGE
  const tear = (out: number) =>
    tornNetwork(source, node, { size, sides: args.sides, out, seed: args.seed })
  const torn = redrawnShape(graph, node, tear(0), besideLayer(graph, node, true))
  const made = [torn]
  if (args.strength > 0) {
    const rim = tear(size * args.strength * 1.6)
    const paper = redrawnShape(graph, node, rim, besideLayer(graph, node, false))
    const color = args.color === undefined ? PAPER_WHITE : drawingColor(figma, args.color)
    graph.updateNode(paper.id, {
      name: `${node.name} torn rim`,
      fills: [solidFill(color)],
      strokes: []
    })
    // The rim is the outer edge now, so it alone casts the shape's shadow.
    graph.updateNode(torn.id, { effects: [] })
    made.push(paper)
  }
  graph.deleteNode(node.id)
  return made
}

const isDrawn = (pattern: Input['pattern']): pattern is Drawn =>
  DRAWN.some((name) => name === pattern)

function drawPattern(figma: FigmaAPI, node: SceneNode, pattern: Drawn, args: Input): SceneNode {
  const graph = graphOf(figma)
  const network = drawnPattern(node, pattern, args)
  if (network.segments.length === 0)
    throw new ToolRefusedError('Nothing to draw: the marks cover nothing here')
  const { inside, group } = putInside(graph, node, [])
  const color = args.color === undefined ? BLACK : drawingColor(figma, args.color)
  return addDrawing(graph, { parentId: inside.id }, drawnOn(graph, group, inside.id, network), {
    name: PATTERN_NAMES[pattern],
    fills: [solidFill(color)]
  })
}

export const patternFill = defineTool({
  name: 'pattern_fill',
  description:
    'Give a shape a ready pattern with its size in pixels: halftone dots, hatching, speed lines, silk, brushed metal, paper, or a torn edge. Halftone and hatching take a `fade` for shading. The same seed draws the same.',
  execution: { kind: 'async', mutation: 'document' },
  input: inputSchema,
  execute: async (figma, args) => {
    const node = changeableLayer(figma, args.id)
    const { pattern } = args
    let made = [node]
    if (pattern === 'TORN_EDGE') made = await tearEdge(figma, node, args)
    else if (isDrawn(pattern)) made = [drawPattern(figma, node, pattern, args)]
    else fillWithMaterial(figma, node, pattern, args)
    return { results: made.map(({ id, name, type }) => ({ id, name, type })) }
  }
})
