import * as v from 'valibot'

import type { SceneGraph, SceneNode } from '@open-pencil/scene-graph'

import type { FigmaAPI } from '#core/figma-api'
import { graphOf } from '#core/figma-api/graph'
import { recoloredLayer, recoloredPicture, type Tones } from '#core/ink/recolor'
import { pictureFillOf } from '#core/pixels/placement'
import { changePicture, editableTarget } from '#core/tools/pixels/run/target'
import { defineTool, toolNumber, ToolRefusedError } from '#core/tools/schema'

import { changeableLayer, colorInput, drawingColor, layerIdsSchema } from './schema'

const inputSchema = v.strictObject({
  ids: layerIdsSchema,
  colors: v.optional(
    v.pipe(
      v.array(colorInput('Hex')),
      v.minLength(2),
      v.maxLength(32),
      v.description('New colours for the darkest places to the brightest; without them they stay')
    )
  ),
  steps: v.optional(
    toolNumber(
      v.pipe(
        v.number(),
        v.integer(),
        v.minValue(2),
        v.maxValue(64),
        v.description('Flat tones with hard edges, that many')
      )
    )
  ),
  pictures: v.optional(
    v.pipe(v.boolean(), v.description('false leaves the pixels of pictures alone')),
    true
  )
})

type Input = v.InferOutput<typeof inputSchema>

/** `nodes` and everything in them, each once. */
function withInside(graph: SceneGraph, nodes: readonly SceneNode[]): SceneNode[] {
  const found = new Set<SceneNode>()
  const visit = (node: SceneNode) => {
    if (found.has(node)) return
    found.add(node)
    for (const child of graph.getChildren(node.id)) visit(child)
  }
  for (const node of nodes) visit(node)
  return [...found]
}

async function run(figma: FigmaAPI, { ids, colors, steps, pictures }: Input) {
  if (!colors && steps === undefined) throw new ToolRefusedError('Give colors, steps, or both')
  const graph = graphOf(figma)
  const tones: Tones = {
    ...(colors && { colors: colors.map((color) => drawingColor(figma, color)) }),
    steps
  }
  const layers = withInside(
    graph,
    ids.map((id) => changeableLayer(figma, id))
  )
  const pictureIds = pictures
    ? layers.filter((node) => pictureFillOf(node)).map(({ id }) => id)
    : []
  // Every picture is checked first, so a refusal leaves nothing half recoloured.
  for (const id of pictureIds) editableTarget(figma, id)
  for (const node of layers) graph.updateNode(node.id, recoloredLayer(node, tones))
  for (const id of pictureIds)
    await changePicture(figma, id, (grid) => [recoloredPicture(grid, tones)])
  return { layers: layers.length, pictures: pictureIds.length }
}

export const mapColors = defineTool({
  name: 'map_colors',
  description:
    'Recolour layers, everything in them, and their pictures at once: `colors` replace every colour by how bright it is (a gradient map), `steps` turn soft shading into flat tones with hard edges (cel shading, posterising). Colours let go of their styles and variables; undo brings all of it back.',
  execution: { kind: 'async', mutation: 'document' },
  input: inputSchema,
  execute: run
})
