import type * as AppTabs from '@/app/tabs'

import { expect, test, useEditorSetup } from '#tests/e2e/fixtures'
import { propertySection } from '#tests/helpers/properties'
import { pageModule } from '#tests/helpers/runner/browser/handle'
import { toolbarToolTestId } from '#tests/helpers/test-ids'

const editor = useEditorSetup('/?test&no-rulers')

/** A 200 px path from (200, 300) with a 40 px stroke, selected and shown at 100%. */
async function addPath() {
  await editor.canvas.setView({ panX: 0, panY: 0, zoom: 1 })
  await editor.page.evaluate(() => {
    const store = window.openPencil?.getStore?.()
    if (!store) throw new Error('OpenPencil store not initialized')
    for (const { id } of store.graph.getChildren(store.state.currentPageId)) {
      store.graph.deleteNode(id)
    }
    const flat = { x: 0, y: 0 }
    const { id } = store.graph.createNode('VECTOR', store.state.currentPageId, {
      x: 200,
      y: 300,
      width: 200,
      height: 0,
      fills: [],
      strokes: [
        {
          type: 'SOLID',
          color: { r: 1, g: 0, b: 0, a: 1 },
          opacity: 1,
          visible: true,
          weight: 40,
          align: 'CENTER'
        }
      ],
      vectorNetwork: {
        vertices: [flat, { x: 200, y: 0 }],
        segments: [{ start: 0, end: 1, tangentStart: flat, tangentEnd: flat }],
        regions: []
      }
    })
    store.select([id])
    store.undo.clear()
    store.requestRender()
  })
  await editor.canvas.waitForRender()
}

/** Each width point of the path as where it is, its ascent, and its descent, along the path. */
const widths = () =>
  editor.page.evaluate(() => {
    const store = window.openPencil?.getStore?.()
    if (!store) throw new Error('OpenPencil store not initialized')
    const [path] = store.graph.getChildren(store.state.currentPageId)
    return path.variableWidthPoints
      .map(({ position, ascent, descent }) => [position, ascent, descent])
      .toSorted(([a], [b]) => a - b)
  })

test('Shift+W adds, widens, moves, and removes width points on an open path', async () => {
  const { canvas, page } = editor
  await addPath()
  await canvas.pressKey('Enter')
  await canvas.pressKey('Shift+KeyW')
  expect(await page.evaluate(() => window.openPencil?.getStore?.().state.activeTool ?? null)).toBe(
    'VARIABLE_WIDTH'
  )
  await canvas.click(300, 300)
  expect(await widths()).toEqual([
    [0, 0.5, 0.5],
    [0.5, 0.5, 0.5],
    [1, 0.5, 0.5]
  ])
  // The handles of a 40 px stroke are 20 px off the path.
  await canvas.drag(300, 280, 300, 260)
  expect((await widths())[1]).toEqual([0.5, 1, 1])
  await page.keyboard.down('Alt')
  await canvas.drag(300, 340, 300, 310)
  await page.keyboard.up('Alt')
  expect((await widths())[1]).toEqual([0.5, 1, 0.25])
  await canvas.drag(300, 300, 350, 300)
  expect((await widths())[1]).toEqual([0.75, 1, 0.25])
  await canvas.pressKey('Delete')
  await canvas.pressKey('Escape')
  await canvas.pressKey('Escape')
  expect(await widths()).toHaveLength(2)
})

test('the toolbar picks the tool, and Escape takes back a drag that is still going', async () => {
  const { canvas, page } = editor
  await addPath()
  await canvas.pressKey('Enter')
  const tool = page.getByTestId(toolbarToolTestId('VARIABLE_WIDTH'))
  await tool.click()
  await expect(tool).toHaveAttribute('aria-pressed', 'true')
  await canvas.click(300, 300)
  const before = await widths()
  expect(before).toHaveLength(3)
  const box = await canvas.canvas.boundingBox()
  if (!box) throw new Error('The canvas has no box')
  await page.mouse.move(box.x + 300, box.y + 280)
  await page.mouse.down()
  await page.mouse.move(box.x + 300, box.y + 250, { steps: 4 })
  // Until the drag ends, what is shown is the open path's own, not yet the layer's.
  const shown = () =>
    page.evaluate(() => {
      const points = window.openPencil?.getStore?.().state.nodeEditState?.widthPoints ?? []
      return points.map(({ ascent, descent }) => [ascent, descent])
    })
  await expect.poll(shown).toContainEqual([1.25, 1.25])
  await page.keyboard.press('Escape')
  await expect.poll(shown).not.toContainEqual([1.25, 1.25])
  await expect(tool).toHaveAttribute('aria-pressed', 'true')
  await page.mouse.move(box.x + 300, box.y + 220, { steps: 4 })
  await page.mouse.up()
  await canvas.waitForRender()
  expect(await widths()).toEqual(before)
  const open = () =>
    page.evaluate(() => {
      const state = window.openPencil?.getStore?.().state
      return [state?.activeTool, !!state?.nodeEditState]
    })
  expect(await open()).toEqual(['VARIABLE_WIDTH', true])
  await canvas.pressKey('Escape')
  expect(await open()).toEqual(['SELECT', true])
  await canvas.pressKey('Escape')
  expect(await open()).toEqual(['SELECT', false])
})

test('widths set by hand show as Custom and are there again after saving and reopening', async () => {
  const { canvas, page } = editor
  await addPath()
  await canvas.pressKey('Enter')
  await canvas.pressKey('Shift+KeyW')
  await canvas.click(300, 300)
  await canvas.drag(300, 280, 300, 260)
  await canvas.pressKey('Escape')
  await canvas.pressKey('Escape')
  const before = await widths()
  expect(before).toEqual([
    [0, 0.5, 0.5],
    [0.5, 1, 1],
    [1, 0.5, 0.5]
  ])
  await propertySection(page, 'Stroke').getByRole('button', { name: 'Stroke settings' }).click()
  const profile = page.locator('[data-property="stroke-width-profile"]')
  await expect(profile).toHaveText('Custom')
  await page.keyboard.press('Escape')

  // A real file, in the browser's own storage, where the file picker would name one on the disk.
  await page.evaluate(async () => {
    const folder = await navigator.storage.getDirectory()
    const handle = await folder.getFileHandle('widths.fig', { create: true })
    window.showSaveFilePicker = async () => handle
  })
  expect(await page.evaluate(() => window.openPencil?.getStore?.().saveFigFile())).toBe(true)
  const tabs = await pageModule<typeof AppTabs>(page, '/src/app/tabs/index.ts')
  await tabs.evaluate(async ({ openFileInNewTab }) => {
    const folder = await navigator.storage.getDirectory()
    const saved = await (await folder.getFileHandle('widths.fig')).getFile()
    await openFileInNewTab(new File([await saved.arrayBuffer()], 'reopened.fig'))
  })
  await expect(page.locator('[data-slot="tab-item"]').filter({ hasText: 'reopened' })).toBeVisible()
  await expect.poll(widths).toEqual(before)
})

test('a rectangle takes a width profile, one with rounded corners does not', async () => {
  const { canvas, page } = editor
  await addPath()
  await page.evaluate(() => {
    const store = window.openPencil?.getStore?.()
    if (!store) throw new Error('OpenPencil store not initialized')
    const [path] = store.graph.getChildren(store.state.currentPageId)
    const { strokes } = path
    store.graph.deleteNode(path.id)
    const props = { x: 200, y: 200, width: 200, height: 140, fills: [], strokes }
    const { id } = store.graph.createNode('RECTANGLE', store.state.currentPageId, props)
    store.select([id])
  })
  await propertySection(page, 'Stroke').getByRole('button', { name: 'Stroke settings' }).click()
  const profile = page.locator('[data-property="stroke-width-profile"]')
  await profile.click()
  await page.getByRole('option', { name: 'Wedge' }).click()
  await expect(profile).toHaveText('Wedge')
  expect(await widths()).toHaveLength(2)
  await page.evaluate(() => {
    const store = window.openPencil?.getStore?.()
    const [id] = store?.state.selectedIds ?? []
    store?.updateNode(id, { cornerRadius: 12 })
  })
  await expect(profile).toBeDisabled()
  await expect(profile).toHaveText('Uniform')
  await page.keyboard.press('Escape')
  await canvas.waitForRender()
})

test('the stroke settings give a path a width profile and flip it', async () => {
  const { canvas, page } = editor
  await addPath()
  await propertySection(page, 'Stroke').getByRole('button', { name: 'Stroke settings' }).click()
  const settings = page.getByRole('dialog', { name: 'Stroke settings' })
  const flip = settings.getByRole('button', { name: 'Flip width profile' })
  await expect(flip).toBeDisabled()
  const profile = settings.locator('[data-property="stroke-width-profile"]')
  await expect(profile).toHaveText('Uniform')
  await profile.click()
  await page.getByRole('option', { name: 'Wedge' }).click()
  await expect(profile).toHaveText('Wedge')
  expect(await widths()).toEqual([
    [0, 0.5, 0.5],
    [1, 0, 0]
  ])
  await flip.click()
  await expect.poll(widths).toEqual([
    [0, 0, 0],
    [1, 0.5, 0.5]
  ])
  await page.keyboard.press('Escape')
  await expect(settings).toHaveCount(0)
  await canvas.undo()
  await canvas.undo()
  expect(await widths()).toEqual([])
})
