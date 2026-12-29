import { describe, expect, test } from 'bun:test'

import { getTool, refused, setupToolTest } from '#core-tests/helpers/tools'

describe('tools that give a layer a new ID', () => {
  test('convert_to_components names the old and the new ID of each layer', async () => {
    const { graph, figma } = setupToolTest()
    const frame = figma.createFrame()
    frame.name = 'Card'
    const child = figma.createRectangle()
    frame.appendChild(child)
    const shape = figma.createRectangle()
    shape.name = 'Dot'

    const answer = await getTool('convert_to_components').execute(figma, {
      ids: [frame.id, shape.id, frame.id]
    })
    const [card, dot] = figma.currentPage.children
    expect(answer).toEqual({
      converted: [
        { old_id: frame.id, new_id: card.id, name: 'Card', old_id_gone: true },
        { old_id: shape.id, new_id: dot.id, name: dot.name, old_id_gone: false }
      ]
    })
    expect(card.id).not.toBe(frame.id)
    expect(graph.getNode(frame.id)).toBeUndefined()
    expect(graph.getNode(card.id)).toMatchObject({ type: 'COMPONENT', childIds: [child.id] })
    expect(graph.getNode(dot.id)).toMatchObject({ type: 'COMPONENT', childIds: [shape.id] })
  })

  test('convert_to_components converts nothing when a layer is missing', async () => {
    const { graph, figma } = setupToolTest()
    const frame = figma.createFrame()
    expect(
      await refused(() =>
        getTool('convert_to_components').execute(figma, { ids: [frame.id, '0:404'] })
      )
    ).toEqual({ error: 'Nodes not found: 0:404' })
    expect(graph.getNode(frame.id)?.type).toBe('FRAME')
  })

  test.each([
    ['another type', '<Rectangle name="New" w={20} h={20} />', false],
    ['the same type', '<Frame name="New" w={20} h={20} />', true]
  ])('replace_node by %s answers with an ID that exists', async (_label, jsx, kept) => {
    const { graph, figma } = setupToolTest()
    const frame = figma.createFrame()
    const answer = await getTool('replace_node').execute(figma, { id: frame.id, jsx })
    const [now] = figma.currentPage.children
    expect(answer).toMatchObject({ id: now.id, replaced_id: frame.id, name: 'New' })
    expect(graph.getNode(now.id)?.name).toBe('New')
    expect(now.id === frame.id).toBe(kept)
  })

  test('combine_as_variants names the set and the components in it, which keep their IDs', async () => {
    const { graph, figma } = setupToolTest()
    const ids = ['Button/Primary', 'Button/Quiet'].map((name) =>
      Object.assign(figma.createComponent(), { name })
    )
    const answer = await getTool('combine_as_variants').execute(figma, {
      ids: ids.map(({ id }) => id)
    })
    const [set] = figma.currentPage.children
    expect(answer).toMatchObject({
      id: set.id,
      type: 'COMPONENT_SET',
      variants: ids.map(({ id }) => ({ id }))
    })
    expect(graph.getNode(set.id)?.childIds).toEqual(ids.map(({ id }) => id))
  })
})
