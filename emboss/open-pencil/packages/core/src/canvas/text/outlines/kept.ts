import type { Path } from '@open-pencil/canvaskit'
import type { SceneGraph, SceneNode } from '@open-pencil/scene-graph'

import type { SkiaRenderer } from '#core/canvas/renderer/skia'
import { savedGlyphsAtDrawnBaselines } from '#core/canvas/text/derived'
import { PARAGRAPH_INPUT_KEYS } from '#core/canvas/text/paragraph/inputs'

import { textGlyphPaths } from './glyphs'

/** What a text's glyph outlines are built from; anything else about it may change under them. */
export const GLYPH_INPUT_KEYS = [
  ...PARAGRAPH_INPUT_KEYS,
  'textAlignVertical',
  'textPathData',
  'derivedTextGlyphs'
] as const satisfies readonly (keyof SceneNode)[]

interface KeptGlyphs {
  node: SceneNode
  fontGeneration: number
  inputs: SceneNode[(typeof GLYPH_INPUT_KEYS)[number]][]
  paths: Path[] | null
}

/** Text on a path is outlined from the glyphs that stand along it, other text as it is laid out. */
function outlineGlyphs(r: SkiaRenderer, node: SceneNode): Path[] | null {
  const onPath = node.textPathData ? savedGlyphsAtDrawnBaselines(r, node) : null
  return onPath ? [onPath] : textGlyphPaths(r, node)
}

/**
 * The glyph outlines outline view draws. They are costly to build, so each text keeps its own
 * until what they are built from changes, whatever else on the page does.
 */
export class KeptGlyphOutlines {
  private readonly byNode = new Map<string, KeptGlyphs>()

  get size(): number {
    return this.byNode.size
  }

  /** `node`'s glyphs, borrowed until they change, or null when its fonts give no outlines. */
  of(r: SkiaRenderer, node: SceneNode): Path[] | null {
    const kept = this.byNode.get(node.id)
    if (
      kept?.node === node &&
      kept.fontGeneration === r.fontGeneration &&
      GLYPH_INPUT_KEYS.every((key, index) => kept.inputs[index] === node[key])
    ) {
      return kept.paths
    }
    this.forget(node.id)
    const paths = outlineGlyphs(r, node)
    this.byNode.set(node.id, {
      node,
      fontGeneration: r.fontGeneration,
      inputs: GLYPH_INPUT_KEYS.map((key) => node[key]),
      paths
    })
    return paths
  }

  forget(nodeId: string): void {
    for (const path of this.byNode.get(nodeId)?.paths ?? []) path.delete()
    this.byNode.delete(nodeId)
  }

  /** Lets go of layers `graph` no longer holds, those of another document among them. */
  forgetDeleted(graph: SceneGraph): void {
    for (const [nodeId, { node }] of this.byNode) {
      if (graph.getNode(nodeId) !== node) this.forget(nodeId)
    }
  }

  clear(): void {
    for (const nodeId of this.byNode.keys()) this.forget(nodeId)
  }
}
