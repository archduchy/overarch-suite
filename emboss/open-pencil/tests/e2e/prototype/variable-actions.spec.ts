import type { SceneNode } from '@open-pencil/scene-graph'

import { expect, test, useEditorSetup } from '#tests/e2e/fixtures'

const editor = useEditorSetup()

/** A frame with an interaction that does nothing yet, and variables for its actions to set. */
test.beforeAll(async () => {
  await editor.page.evaluate(() => {
    const store = window.openPencil?.getStore?.()
    if (!store) throw new Error('OpenPencil store not initialized')
    const { graph } = store
    const state = graph.createCollection('State')
    graph.createVariable('count', 'FLOAT', state.id, 1)
    graph.createVariable('open', 'BOOLEAN', state.id, false)
    graph.createVariable('accent', 'COLOR', state.id, { r: 1, g: 0, b: 0, a: 1 })
    const theme = graph.createCollection('Theme')
    graph.createMode(theme.id, 'Dark')
    const frame = store.createShape('FRAME', 0, 0, 300, 400)
    store.select([frame])
    store.addInteraction([frame], { trigger: { type: 'ON_CLICK' }, actions: [{ type: 'NONE' }] })
  })
  await editor.page.keyboard.press('Shift+E')
  await editor.page.getByTestId('interaction-row').getByText('On click').click()
})

const details = () => editor.page.getByTestId('interaction-details')
const undo = () => editor.page.evaluate(() => window.openPencil?.getStore?.().undoAction())

/** The actions the frame has now, with variables and modes by name. */
function actions() {
  return editor.page.evaluate(() => {
    const store = window.openPencil?.getStore?.()
    if (!store) throw new Error('OpenPencil store not initialized')
    const { graph } = store
    const frame = [...graph.getAllNodes()].find((node: SceneNode) => node.interactions.length > 0)
    const names = new Map<string, string>()
    for (const { id, name } of graph.variables.values()) names.set(id, name)
    for (const { id, name, modes } of graph.variableCollections.values()) {
      names.set(id, name)
      for (const mode of modes) names.set(mode.modeId, mode.name)
    }
    return JSON.parse(
      JSON.stringify(frame?.interactions[0].actions, (_, value) => names.get(value) ?? value)
    )
  })
}

async function choose(field: ReturnType<typeof details>, name: string) {
  await field.click()
  await editor.page.getByRole('option', { name, exact: true }).click()
}
const property = (name: string) => details().locator(`[data-property="${name}"]`)

test('an action sets a variable to a value or a formula that uses the variable', async () => {
  await choose(property('action-kind'), 'Set variable')
  await choose(property('action-variable'), 'count')
  await expect.poll(actions).toEqual([{ type: 'SET_VARIABLE', variableId: 'count', value: 1 }])

  const field = details().getByTestId('action-value').getByRole('textbox')
  await field.fill('{count} + 1')
  await field.press('Enter')
  await expect
    .poll(actions)
    .toMatchObject([{ variableId: 'count', value: { expression: 'FORMULA', type: 'FLOAT' } }])
  await expect(editor.page.getByTestId('interaction-row')).toContainText('Set count')

  await field.fill('{open}')
  await field.press('Enter')
  await expect(details().getByTestId('action-value')).toContainText('This gives')

  await undo()
  await expect.poll(actions).toMatchObject([{ variableId: 'count', value: 1 }])
})

test('an action switches a collection to a mode', async () => {
  await choose(property('action-kind'), 'Set variable mode')
  await choose(property('action-collection'), 'Theme')
  await choose(property('action-mode'), 'Dark')
  await expect
    .poll(actions)
    .toEqual([{ type: 'SET_VARIABLE_MODE', collectionId: 'Theme', modeId: 'Dark' }])
})

test('a conditional tries its conditions in turn, with actions of their own', async () => {
  await choose(property('action-kind'), 'Conditional')
  const blocks = details().getByTestId('action-block')
  await expect(blocks).toHaveCount(2)

  const condition = blocks.nth(0).getByTestId('action-value').getByRole('textbox')
  await condition.fill('{count} >= 3')
  await condition.press('Enter')
  await blocks.nth(0).getByTestId('action-block-add').click()
  await choose(blocks.nth(0).locator('[data-property="action-kind"]'), 'Back')
  await blocks.nth(1).getByTestId('action-block-add').click()
  await choose(blocks.nth(1).locator('[data-property="action-kind"]'), 'Conditional')
  await expect.poll(actions).toMatchObject([
    {
      type: 'CONDITIONAL',
      blocks: [
        { condition: { expression: 'FORMULA' }, actions: [{ type: 'BACK' }] },
        { condition: null, actions: [{ type: 'CONDITIONAL', blocks: [{}, {}] }] }
      ]
    }
  ])
  await expect(editor.page.getByTestId('interaction-row')).toContainText('If {count} >= 3')
  await undo()

  await details().getByTestId('action-else-if-add').click()
  await expect(blocks).toHaveCount(3)
  // A condition has no CSS form, so its head holds just the button that removes it.
  await expect(details().getByTestId('variables-css-expression')).toHaveCount(0)
  await blocks.nth(1).getByTestId('action-block-remove').click({ trial: true })
  await blocks.nth(2).getByTestId('action-block-remove').click()
  await expect
    .poll(actions)
    .toMatchObject([{ blocks: [{ actions: [{ type: 'BACK' }] }, { condition: false }] }])
  await undo()
  await expect(blocks).toHaveCount(3)
  await expect(blocks.nth(2).locator('[data-property="action-kind"]')).toContainText('None')
})

test('one session of the color picker is one undo step', async () => {
  await choose(property('action-kind').first(), 'Set variable')
  await choose(property('action-variable'), 'accent')
  await details()
    .getByTestId('action-value')
    .getByRole('button', { name: /color/i })
    .first()
    .click()
  // The color area starts right under the picker's title.
  const title = await editor.page.getByTestId('color-picker-drag').boundingBox()
  if (!title) throw new Error('The color picker is not open')
  const top = title.y + title.height
  await editor.page.mouse.move(title.x + title.width / 2, top + 80)
  await editor.page.mouse.down()
  await editor.page.mouse.move(title.x + 60, top + 50, { steps: 5 })
  await editor.page.mouse.up()
  const red = [{ type: 'SET_VARIABLE', variableId: 'accent', value: { r: 1, g: 0, b: 0, a: 1 } }]
  await expect.poll(actions).not.toEqual(red)
  await undo()
  await expect.poll(actions).toEqual(red)
})
