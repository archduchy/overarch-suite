import { beforeAll, describe, expect, test } from 'bun:test'

import { refused } from '#core-tests/helpers/tools'

import { createEditor } from '@open-pencil/core'
import { FigmaAPI } from '@open-pencil/core/figma-api'
import { SceneGraph } from '@open-pencil/scene-graph'
import { registerTestFont } from '@open-pencil/test-support/fonts/bundled'

import type { ToolDef } from '#core/tools/schema'
import { applyStyle, createStyle, deleteStyles, editStyle, listStyles } from '#core/tools/styles'

beforeAll(() => registerTestFont())

function setup() {
  const graph = new SceneGraph()
  const figma = new FigmaAPI(graph)
  const run = async (tool: ToolDef, args: Record<string, unknown>) => {
    await tool.loadFonts(figma, args)
    return tool.execute(figma, args)
  }
  return { graph, figma, run }
}

describe('style tools', () => {
  test('a color style is made, applied, restyled, moved and deleted by name', async () => {
    const { figma, run } = setup()
    const layer = figma.createRectangle()
    expect(
      await run(createStyle, {
        type: 'color',
        name: 'Brand/Primary',
        description: 'Buttons',
        color: '#ff0000',
        apply_to: [layer.id]
      })
    ).toMatchObject({ name: 'Brand/Primary' })
    await run(createStyle, { type: 'color', name: 'Brand/Second', color: '#00ff0080' })
    expect(
      await run(applyStyle, { ids: [layer.id], use: 'stroke', style: 'Brand/Second' })
    ).toEqual({ ids: [layer.id], use: 'stroke', style: 'Brand/Second' })
    expect(await run(listStyles, { type: 'color' })).toMatchObject({
      color: [
        { name: 'Brand/Primary', value: ['#FF0000'], description: 'Buttons' },
        { name: 'Brand/Second', value: ['#00FF00 50%'] }
      ]
    })
    expect(
      await run(editStyle, { style: 'Brand/Primary', color: '#0000ff', after: 'Brand/Second' })
    ).toMatchObject({ consumers: 1 })
    expect(layer.fills).toMatchObject([{ color: { r: 0, g: 0, b: 1 } }])
    expect(await run(listStyles, { query: 'brand' })).toMatchObject({
      color: [{ name: 'Brand/Second' }, { name: 'Brand/Primary' }]
    })
    expect(await run(deleteStyles, { styles: ['Brand/Primary'] })).toEqual({
      deleted: ['Brand/Primary']
    })
    expect(layer.fillStyleId).toBe('')
    expect(layer.fills).toMatchObject([{ color: { r: 0, g: 0, b: 1 } }])
  })

  test('a text style takes values and a layer’s look', async () => {
    const { graph, figma, run } = setup()
    const page = graph.getPages()[0]
    const text = graph.createNode('TEXT', page.id, { text: 'Hello', fontFamily: 'Inter' })
    const made = await run(createStyle, {
      type: 'text',
      name: 'Title',
      text: {
        family: 'Inter',
        style: 'Regular',
        size: 32,
        line_height: '150%',
        letter_spacing: -1
      },
      apply_to: [text.id]
    })
    expect(made).toMatchObject({ name: 'Title' })
    const layer = graph.getNode(text.id)
    expect(layer?.fontSize).toBe(32)
    expect(layer?.letterSpacing).toEqual({ value: -1, unit: 'PIXELS' })
    expect(figma.getNodeById(text.id)?.lineHeight).toEqual({ unit: 'PERCENT', value: 150 })
    expect(await run(createStyle, { type: 'text', name: 'Copy', from: text.id })).toMatchObject({
      name: 'Copy'
    })
    expect(await run(listStyles, { query: 'copy' })).toMatchObject({
      text: [{ name: 'Copy', value: { size: 32 } }]
    })
    expect(await run(editStyle, { style: 'Title', text: { size: 20 } })).toMatchObject({
      consumers: 1
    })
    expect(figma.getNodeById(text.id)?.fontSize).toBe(20)
  })

  test('effect and grid styles take their values', async () => {
    const { graph, figma, run } = setup()
    const frame = figma.createFrame()
    await run(createStyle, {
      type: 'effect',
      name: 'Card',
      effects: [{ type: 'DROP_SHADOW', y: 8, radius: 12 }, { type: 'BACKGROUND_BLUR' }],
      apply_to: [frame.id]
    })
    await run(createStyle, {
      type: 'grid',
      name: 'Desktop',
      grids: [{ pattern: 'COLUMNS', count: 12, gutter: 24 }],
      apply_to: [frame.id]
    })
    expect(graph.getNode(frame.id)).toMatchObject({
      effects: [{ type: 'DROP_SHADOW', radius: 12 }, { type: 'BACKGROUND_BLUR' }],
      layoutGrids: [{ pattern: 'COLUMNS', count: 12, gutterSize: 24 }]
    })
    expect(await run(listStyles, { type: 'grid' })).toMatchObject({
      grid: [{ name: 'Desktop', value: [{ pattern: 'COLUMNS', count: 12, gutter: 24, margin: 0 }] }]
    })
  })

  test('a wrong call says what is wrong and leaves no style behind', async () => {
    const { graph, figma, run } = setup()
    const layer = figma.createRectangle()
    expect(await refused(() => run(createStyle, { type: 'color', name: 'A' }))).toEqual({
      error: 'A color style needs from or color'
    })
    expect(
      await refused(() => run(createStyle, { type: 'text', name: 'A', from: layer.id }))
    ).toMatchObject({
      error: expect.stringContaining('is not a text layer')
    })
    expect(await run(listStyles, {})).toEqual({})
    expect(graph.getNode(layer.id)?.fillStyleId).toBeNull()
    expect(
      await refused(() => run(applyStyle, { ids: [layer.id], use: 'fill', style: 'Nope' }))
    ).toMatchObject({
      error: expect.stringContaining('list_styles')
    })
  })

  test('one call is one undo step', async () => {
    const editor = createEditor({ graph: new SceneGraph() })
    const { graph } = editor
    const layer = graph.createNode('RECTANGLE', graph.getPages()[0].id)
    const figma = new FigmaAPI(graph)
    editor.recordEdit({ label: 'Create style' }, () =>
      createStyle.execute(figma, {
        type: 'color',
        name: 'Red',
        color: '#ff0000',
        apply_to: [layer.id]
      })
    )
    editor.undoAction()
    expect(graph.getNode(layer.id)?.fillStyleId).toBeNull()
    expect(listStyles.execute(figma, {})).toEqual({})
  })
})
