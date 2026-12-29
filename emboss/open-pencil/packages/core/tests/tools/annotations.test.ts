import { describe, expect, test } from 'bun:test'

import { refused } from '#core-tests/helpers/tools'

import { FigmaAPI } from '@open-pencil/core/figma-api'
import { SceneGraph } from '@open-pencil/scene-graph'

import { addAnnotation, listAnnotations, removeAnnotation } from '#core/tools/annotations'

function setup() {
  const graph = new SceneGraph()
  const figma = new FigmaAPI(graph)
  const frame = figma.createFrame()
  frame.name = 'Card'
  frame.resize(120, 80)
  return { graph, figma, frame }
}

describe('annotation tools', () => {
  test('agents add a note with a category and pinned values, list it, and remove it', async () => {
    const { graph, figma, frame } = setup()
    expect(
      await addAnnotation.execute(figma, {
        node: frame.id,
        text: ' Sticky ',
        properties: ['width'],
        category: 'Development'
      })
    ).toEqual({ node: frame.id, index: 0 })
    // The note names a category the document now keeps.
    expect(graph.getNode(graph.rootId)?.annotationCategories.length).toBeGreaterThan(0)
    expect(await listAnnotations.execute(figma, { node: frame.id })).toMatchObject({
      annotations: [
        {
          node: frame.id,
          name: 'Card',
          index: 0,
          text: 'Sticky',
          category: 'Development',
          properties: { width: '120' }
        }
      ],
      measurements: []
    })
    expect(await removeAnnotation.execute(figma, { node: frame.id, index: 0 })).toEqual({
      node: frame.id,
      left: 0
    })
    expect(await listAnnotations.execute(figma, {})).toMatchObject({ annotations: [] })
  })

  test('measurements are listed with their distance', async () => {
    const { graph, figma, frame } = setup()
    const page = graph.getPages()[0]
    graph.updateNode(page.id, {
      measurements: [
        {
          id: '1:0',
          start: { nodeId: frame.id, side: 'LEFT' },
          end: { nodeId: frame.id, side: 'RIGHT' },
          offset: { type: 'INNER', relative: 0 },
          freeText: ''
        }
      ]
    })
    expect(await listAnnotations.execute(figma, {})).toMatchObject({
      measurements: [{ distance: 120 }]
    })
  })

  test('refusals say what to send instead', async () => {
    const { figma, frame } = setup()
    expect(
      await refused(() =>
        addAnnotation.execute(figma, { node: frame.id, text: 'x', category: 'Nope' })
      )
    ).toEqual({ error: expect.stringContaining('No category named Nope; the document has') })
    expect(await refused(() => addAnnotation.execute(figma, { node: frame.id }))).toEqual({
      error: 'An annotation needs text or properties'
    })
    expect(
      await refused(() => removeAnnotation.execute(figma, { node: frame.id, index: 0 }))
    ).toEqual({
      error: 'Card has 0 annotations, from index 0'
    })
  })
})
