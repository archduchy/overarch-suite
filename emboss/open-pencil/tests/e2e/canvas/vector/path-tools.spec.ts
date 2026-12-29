import { expect, test, useEditorSetup } from '#tests/e2e/fixtures'
import { openAppMenu } from '#tests/helpers/menu'

const editor = useEditorSetup('/?test&no-rulers')

type Box = [x: number, y: number, width: number, height: number]

/** Empties the page, adds layers of one type at these boxes, selects them, and shows the page at 100%. */
async function add(type: 'RECTANGLE' | 'ELLIPSE' | 'VECTOR', boxes: Box[]) {
  await editor.canvas.setView({ panX: 0, panY: 0, zoom: 1 })
  const ids = await editor.page.evaluate(
    ({ type, boxes }) => {
      const store = window.openPencil?.getStore?.()
      if (!store) throw new Error('OpenPencil store not initialized')
      for (const { id } of store.graph.getChildren(store.state.currentPageId)) {
        store.graph.deleteNode(id)
      }
      const flat = { x: 0, y: 0 }
      const nodes = boxes.map(([x, y, width, height]) =>
        store.graph.createNode(type, store.state.currentPageId, {
          x,
          y,
          width,
          height,
          fills: [{ type: 'SOLID', color: { r: 1, g: 0, b: 0, a: 1 }, opacity: 1, visible: true }],
          ...(type === 'VECTOR' && {
            vectorNetwork: {
              vertices: [flat, { x: width, y: 0 }, { x: width, y: height }, { x: 0, y: height }],
              segments: [0, 1, 2, 3].map((start) => ({
                start,
                end: (start + 1) % 4,
                tangentStart: flat,
                tangentEnd: flat
              })),
              regions: [{ windingRule: 'NONZERO' as const, loops: [[0, 1, 2, 3]] }]
            }
          })
        })
      )
      store.select(nodes.map(({ id }) => id))
      store.requestRender()
      return nodes.map(({ id }) => id)
    },
    { type, boxes }
  )
  await editor.canvas.waitForRender()
  return ids
}

/** The page's layers, lowest first. */
function layers() {
  return editor.page.evaluate(() => {
    const store = window.openPencil?.getStore?.()
    if (!store) throw new Error('OpenPencil store not initialized')
    return store.graph.getChildren(store.state.currentPageId).map((node) => ({
      type: node.type,
      text: node.text,
      onPath: node.textPathData !== null && node.textPathData !== undefined,
      box: [node.x, node.y, node.width, node.height].map(Math.round),
      regions: node.vectorNetwork?.regions.map(({ fills }) => fills?.length ?? null) ?? []
    }))
  })
}

const boxes = async () => (await layers()).map(({ box }) => box)

const tool = () =>
  editor.page.evaluate(() => window.openPencil?.getStore?.().state.activeTool ?? null)

async function runObjectCommand(name: string) {
  const menu = await openAppMenu(editor.page, 'Object')
  await menu.getByRole('menuitem', { name, exact: true }).click()
}

test('X cuts an open path, Shift+B empties a part, and Q lassoes points', async () => {
  const [id] = await add('VECTOR', [[200, 200, 200, 200]])
  await editor.page.evaluate((path) => {
    window.openPencil?.getStore?.().enterNodeEditMode(path)
  }, id)
  await editor.canvas.pressKey('x')
  expect(await tool()).toBe('CUT')
  await editor.canvas.drag(280, 170, 280, 430)
  expect((await layers())[0].regions).toEqual([null, null])
  await editor.canvas.pressKey('Shift+KeyB')
  expect(await tool()).toBe('PAINT_BUCKET')
  await editor.canvas.hover(240, 300)
  await editor.canvas.click(240, 300)
  expect((await layers())[0].regions.toSorted()).toEqual([0, null])
  await editor.canvas.pressKey('q')
  expect(await tool()).toBe('LASSO')
  await editor.canvas.drag(180, 180, 420, 215)
  await editor.canvas.pressKey('Escape')
  expect(await tool()).toBe('SELECT')
  await editor.canvas.pressKey('Escape')
  // Outside a path the same keys do nothing of theirs.
  await editor.canvas.pressKey('q')
  expect(await tool()).toBe('SELECT')
  editor.canvas.assertNoErrors()
})

test('clicking a path with the text tool types along it', async () => {
  await add('ELLIPSE', [[250, 200, 240, 240]])
  await editor.canvas.pressKey('Escape')
  await editor.canvas.pressKey('t')
  await editor.canvas.hover(370, 200)
  await editor.canvas.click(370, 200)
  await editor.page.keyboard.type('Round and round')
  await editor.canvas.pressKey('Escape')
  expect(await layers()).toMatchObject([
    { type: 'TEXT', text: 'Round and round', onPath: true, box: [250, 200, 240, 240] }
  ])
  editor.canvas.assertNoErrors()
})

test('Offset path follows its field, and Cancel puts the shape back', async () => {
  await add('RECTANGLE', [[250, 250, 100, 80]])
  await editor.canvas.clearHistory()
  await runObjectCommand('Offset path')
  const panel = editor.page.getByTestId('path-adjustment-panel')
  await expect(panel).toBeVisible()
  expect(await boxes()).toEqual([[240, 240, 120, 100]])
  await panel.getByTestId('path-adjustment-amount').click()
  await editor.page.keyboard.press('ControlOrMeta+a')
  await editor.page.keyboard.type('-15')
  await editor.page.keyboard.press('Enter')
  await expect.poll(boxes).toEqual([[265, 265, 70, 50]])
  await panel.getByRole('button', { name: 'Done' }).click()
  await expect(panel).toBeHidden()
  await editor.canvas.pressKey('ControlOrMeta+z')
  expect(await layers()).toMatchObject([{ type: 'RECTANGLE', box: [250, 250, 100, 80] }])
  await runObjectCommand('Offset path')
  await panel.getByRole('button', { name: 'Cancel' }).click()
  expect(await layers()).toMatchObject([{ type: 'RECTANGLE', box: [250, 250, 100, 80] }])
  editor.canvas.assertNoErrors()
})

test('the shape builder joins by dragging and takes away with Alt', async () => {
  await add('RECTANGLE', [
    [200, 200, 100, 100],
    [250, 200, 100, 100],
    [320, 200, 100, 100]
  ])
  await runObjectCommand('Shape builder')
  expect(await tool()).toBe('SHAPE_BUILDER')
  await editor.canvas.hover(275, 250)
  expect(
    await editor.page.evaluate(() => window.openPencil?.getStore?.().state.shapeBuilder?.length)
  ).toBe(1)
  await editor.canvas.drag(220, 250, 340, 250)
  expect(await boxes()).toEqual([
    [350, 200, 70, 100],
    [200, 200, 150, 100]
  ])
  await editor.canvas.altDrag(390, 250, 395, 255)
  expect(await boxes()).toEqual([[200, 200, 150, 100]])
  await editor.canvas.pressKey('Escape')
  expect(await tool()).toBe('SELECT')
  editor.canvas.assertNoErrors()
})
