import { expect, test, useEditorSetup } from '#tests/e2e/fixtures'

const editor = useEditorSetup()

/** Two rectangles of different sizes, both selected. */
function createPair() {
  return editor.page.evaluate(() => {
    const store = window.openPencil?.getStore?.()
    if (!store) throw new Error('OpenPencil store not initialized')
    const ids = [
      store.createShape('RECTANGLE', 100, 100, 100, 100),
      store.createShape('RECTANGLE', 300, 260, 60, 60)
    ]
    store.select(ids)
    return ids
  })
}

function positionsOf(ids: string[]) {
  return editor.page.evaluate(
    (ids) =>
      ids.map((id) => {
        const node = window.openPencil?.getStore?.().graph.getNode(id)
        return [node?.x, node?.y]
      }),
    ids
  )
}

const ALIGNED = [
  {
    key: 'Alt+KeyA',
    name: 'left',
    moved: [
      [100, 100],
      [100, 260]
    ]
  },
  {
    key: 'Alt+KeyH',
    name: 'horizontal center',
    moved: [
      [180, 100],
      [200, 260]
    ]
  },
  {
    key: 'Alt+KeyD',
    name: 'right',
    moved: [
      [260, 100],
      [300, 260]
    ]
  },
  {
    key: 'Alt+KeyW',
    name: 'top',
    moved: [
      [100, 100],
      [300, 100]
    ]
  },
  {
    key: 'Alt+KeyV',
    name: 'vertical middle',
    moved: [
      [100, 160],
      [300, 180]
    ]
  },
  {
    key: 'Alt+KeyS',
    name: 'bottom',
    moved: [
      [100, 220],
      [300, 260]
    ]
  }
]

for (const { key, name, moved } of ALIGNED) {
  test(`${key} aligns the selection to its ${name}`, async () => {
    await editor.canvas.clearCanvas()
    const ids = await createPair()
    await editor.page.keyboard.press(key)
    await expect.poll(() => positionsOf(ids)).toEqual(moved)
  })
}

test('an align key typed in a field leaves the layers where they are', async () => {
  await editor.canvas.clearCanvas()
  const ids = await createPair()
  // A click turns the X value into a field.
  await editor.page.locator('[data-property="x"]').first().click()
  await expect(editor.page.locator('input:focus')).toBeVisible()
  await editor.page.keyboard.press('Alt+KeyA')
  await editor.canvas.waitForRender()
  expect(await positionsOf(ids)).toEqual([
    [100, 100],
    [300, 260]
  ])
})
