import { describe, expect, test } from 'bun:test'

import { refused } from '#core-tests/helpers/tools'

import { FigmaAPI } from '@open-pencil/core/figma-api'
import { SceneGraph } from '@open-pencil/scene-graph'

import { bindVariable } from '#core/tools/variables/bindings'
import { deleteCollection, getCollection } from '#core/tools/variables/collections'
import { getVariable, listVariables } from '#core/tools/variables/read'
import { createVariable, deleteVariable, setVariable } from '#core/tools/variables/values'

/** A Theme collection with a Dark mode beside its first, and one number in it. */
function themed() {
  const graph = new SceneGraph()
  const theme = graph.createCollection('Theme')
  const dark = graph.createMode(theme.id, 'Dark')
  if (!dark) throw new Error('Expected a Dark mode')
  const gap = graph.createVariable('gap', 'FLOAT', theme.id, 8)
  return { graph, figma: new FigmaAPI(graph), theme, dark, gap }
}

describe('variable tools take names as well as IDs', () => {
  test('a variable is made, set, read, bound and deleted by name', async () => {
    const { graph, figma, theme, dark, gap } = themed()
    await createVariable.execute(figma, {
      name: 'radius/card',
      type: 'FLOAT',
      collection_id: 'Theme',
      value: '4'
    })
    const radius = graph.getLiveVariables().find(({ name }) => name === 'radius/card')
    expect(radius?.collectionId).toBe(theme.id)

    expect(await setVariable.execute(figma, { id: 'gap', mode: 'Dark', value: '12' })).toEqual({
      id: gap.id,
      mode: dark,
      value: 12
    })
    expect(
      await setVariable.execute(figma, { id: 'Theme/gap', mode: 'Dark', formula: '4 * 4' })
    ).toMatchObject({ id: gap.id, mode: dark, value: 16 })
    expect(await getVariable.execute(figma, { id: 'gap' })).toMatchObject({ id: gap.id })
    expect(await getCollection.execute(figma, { id: 'Theme' })).toMatchObject({ id: theme.id })
    expect(await listVariables.execute(figma, { collection: theme.id })).toMatchObject({ count: 2 })

    const rect = figma.createRectangle()
    expect(
      await bindVariable.execute(figma, {
        node_id: rect.id,
        field: 'cornerRadius',
        variable_id: 'radius/card'
      })
    ).toMatchObject({ variable_id: radius?.id })

    await deleteVariable.execute(figma, { id: 'gap' })
    expect(graph.getLiveVariables().map(({ name }) => name)).toEqual(['radius/card'])
    await deleteCollection.execute(figma, { id: 'Theme' })
    expect(graph.getLiveCollections()).toEqual([])
  })

  test('a name several share is refused with the ID of each, and an ID still works', async () => {
    const { graph, figma, theme, dark, gap } = themed()
    const brand = graph.createCollection('Brand')
    const other = graph.createVariable('gap', 'FLOAT', brand.id, 2)
    const twin = graph.createCollection('Theme')

    expect(
      await refused(() => setVariable.execute(figma, { id: 'gap', mode: 'Dark', value: '1' }))
    ).toEqual({
      error: `Several variables are named "gap"; name one by ID: ${gap.id}, ${other.id}`
    })
    expect(
      await refused(() =>
        createVariable.execute(figma, { name: 'x', type: 'FLOAT', collection_id: 'Theme' })
      )
    ).toEqual({
      error: `Several collections are named "Theme"; name one by ID: ${theme.id}, ${twin.id}`
    })
    const second = graph.createMode(theme.id, 'Dark')
    expect(
      await refused(() => setVariable.execute(figma, { id: gap.id, mode: 'Dark', value: '1' }))
    ).toEqual({
      error: `Collection "Theme" has several modes named "Dark"; name one by ID: ${dark}, ${second}`
    })
    await setVariable.execute(figma, { id: gap.id, mode: dark, value: '1' })
    expect(graph.resolveVariable(gap.id, dark)).toBe(1)
  })

  test('an unknown mode names the ones there are', async () => {
    const { graph, figma, theme, gap } = themed()
    graph.renameMode(theme.id, theme.defaultModeId, 'Light')
    expect(
      await refused(() => setVariable.execute(figma, { id: 'gap', mode: 'Dim', value: '1' }))
    ).toEqual({ error: 'Collection "Theme" has no mode "Dim"; its modes: "Light", "Dark"' })
    expect(graph.resolveVariable(gap.id, theme.defaultModeId)).toBe(8)
  })
})
