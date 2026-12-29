import { beforeAll, describe, expect, test } from 'bun:test'

import type { ShapedText } from '@open-pencil/fig/node-change'
import { SceneGraph, type SceneNode } from '@open-pencil/scene-graph'
import { pixelLength } from '@open-pencil/scene-graph/text'
import { expectDefined } from '@open-pencil/test-support/assert'

import { getCanvasKit } from '#core/canvaskit'
import { withFigExportRuntime } from '#core/io/formats/fig/export/runtime'
import { fontManager } from '#core/text/font/manager'
import { textNodeToOutlineLayout } from '#core/text/outlines'

function textNode(graph: SceneGraph, props: Partial<SceneNode>): SceneNode {
  return graph.createNode('TEXT', graph.getPages()[0].id, {
    fontFamily: 'Inter',
    fontSize: 16,
    width: 400,
    height: 40,
    textAutoResize: 'WIDTH_AND_HEIGHT',
    ...props
  })
}

async function shape(props: Partial<SceneNode>): Promise<ShapedText> {
  const graph = new SceneGraph()
  const node = textNode(graph, props)
  const shaped = await withFigExportRuntime(graph, await getCanvasKit(), async (runtime) =>
    runtime.shapeText(node)
  )
  return expectDefined(shaped, 'shaped text')
}

/** Where the character at `index` is drawn, and how many commands its outline has. */
function glyphOf(shaped: ShapedText, index: number) {
  const glyph = expectDefined(
    shaped.glyphs.find((candidate) => candidate.firstCharacter === index),
    `glyph of character ${index}`
  )
  return { x: glyph.x, commands: glyph.commands?.length ?? 0 }
}

describe('a tab in text', () => {
  beforeAll(async () => {
    const inter = expectDefined(
      await fontManager.fetchBundledFont('/InterVariable.ttf'),
      'bundled Inter font'
    )
    await fontManager.markLoaded('Inter', 'Regular', inter)
    await fontManager.markLoaded('Inter', 'Bold', inter)
  })

  test('is as wide as four spaces and draws nothing', async () => {
    const tab = await shape({ text: 'ab\tcd' })
    const spaces = await shape({ text: 'ab    cd' })
    expect(glyphOf(tab, 2).commands).toBe(0)
    expect(glyphOf(tab, 3).x).toBeCloseTo(glyphOf(spaces, 6).x, 2)
    expect(glyphOf(await shape({ text: '\tcd' }), 1).x).toBeGreaterThan(16)
  })

  test('takes the size of its own style run, and its letter spacing once', async () => {
    const run = (text: string, length: number) =>
      shape({
        text,
        styleRuns: [{ start: 1, length, style: { fontSize: 32, fontWeight: 700 } }]
      })
    const tab = await run('a\tb', 1)
    const spaces = await run('a    b', 4)
    expect(glyphOf(tab, 2).x).toBeCloseTo(glyphOf(spaces, 5).x, 2)

    const plain = glyphOf(await shape({ text: 'a\tb' }), 2).x
    const spaced = glyphOf(await shape({ text: 'a\tb', letterSpacing: pixelLength(10) }), 2).x
    expect(spaced - plain).toBeCloseTo(20, 2)
  })

  test('is as wide where its outlines are laid out without the canvas', () => {
    const graph = new SceneGraph()
    const startOf = (text: string, index: number) =>
      textNodeToOutlineLayout(textNode(graph, { text }))?.glyphs.find(
        (glyph) => glyph.firstCharacter === index
      )
    expect(startOf('ab\tcd', 2)?.commands).toEqual([])
    expect(startOf('ab\tcd', 3)?.x).toBeCloseTo(startOf('ab    cd', 6)?.x ?? 0, 4)
  })
})
