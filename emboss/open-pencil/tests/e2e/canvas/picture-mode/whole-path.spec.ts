import { decodePNG } from '@open-pencil/pixels'
import type { Vector } from '@open-pencil/scene-graph/primitives'

import { expect, test } from '#tests/e2e/fixtures'
import { PictureDriver, PLACE } from '#tests/helpers/picture-mode/driver'
import {
  forgetFile,
  keepFilesInPage,
  keptFile,
  keptFiles
} from '#tests/helpers/picture-mode/page-files'

const RED = [255, 0, 0, 255]
const SIZE = { width: 240, height: 160 }

let picture: PictureDriver

test.beforeEach(async ({ page }) => {
  picture = new PictureDriver(page)
  await keepFilesInPage(page)
  await picture.start()
})

test.afterEach(() => picture.assertNoErrors())

const option = (name: string) => picture.page.getByTestId(`picture-${name}`)

const maskAt = (points: Vector[]) =>
  picture.page.evaluate((at) => {
    const mask = window.openPencil?.getStore?.()?.pictures.session?.recipes.mask
    return at.map(({ x, y }) => mask?.at(x, y) ?? null)
  }, points)

/** Puts the picture into an empty frame of its size, above a blue layer of its left half. */
const frameIt = (id: string) =>
  picture.page.evaluate(
    ({ nodeId, place, size }) => {
      const store = window.openPencil?.getStore?.()
      if (!store) throw new Error('Editor unavailable')
      const { graph, state } = store
      const frame = graph.createNode('FRAME', state.currentPageId, {
        name: 'Card',
        ...place,
        ...size,
        fills: [],
        exportSettings: [{ format: 'png', scale: 1 }]
      })
      graph.createNode('RECTANGLE', frame.id, {
        name: 'Window',
        x: 0,
        y: 0,
        width: size.width / 2,
        height: size.height,
        fills: [{ type: 'SOLID', color: { r: 0, g: 0, b: 1, a: 1 }, opacity: 1, visible: true }]
      })
      graph.reparentNode(nodeId, frame.id)
      graph.updateNode(nodeId, { name: 'Sun', x: 0, y: 0 })
      store.undo.clear()
      return frame.id
    },
    { nodeId: id, place: PLACE, size: SIZE }
  )

/** Selects a layer by its name, as nothing else stays the same in a file opened again. */
const selectNamed = (name: string) =>
  picture.page.evaluate((wanted) => {
    const store = window.openPencil?.getStore?.()
    const node = [...(store?.graph.getAllNodes() ?? [])].find((one) => one.name === wanted)
    if (!store || !node) throw new Error(`No layer ${wanted}`)
    store.select([node.id])
    return node.id
  }, name)

const isPicture = (name: string) => name.endsWith('.png')

/** The colors of the exported frame at some places. */
async function exported(points: Vector[]) {
  const { page } = picture
  await selectNamed('Card')
  await page.getByTestId('export-button').click()
  await expect.poll(async () => (await keptFiles(page)).filter(isPicture)).toHaveLength(1)
  const name = (await keptFiles(page)).find(isPicture) ?? ''
  await expect.poll(async () => (await keptFile(page, name)).length).toBeGreaterThan(0)
  const grid = await decodePNG(await keptFile(page, name))
  await forgetFile(page, name)
  expect([grid.width, grid.height]).toEqual([SIZE.width, SIZE.height])
  return points.map(({ x, y }) => [...grid.colorAt(x, y)])
}

async function addPoints(points: Vector[]) {
  for (const point of points) await picture.tap(point)
  await picture.page.keyboard.press('Enter')
}

test('cut out, painted, applied, clipped, exported, closed and opened again', async ({ page }) => {
  // A red box from 60 to 180 across, on white.
  const dots = []
  for (let y = 40; y < 120; y++) {
    for (let x = 60; x < 180; x++) dots.push({ x, y, color: '#ff0000' })
  }
  const id = await picture.addPicture({ ...SIZE, dots })
  await frameIt(id)
  await selectNamed('Sun')
  await option('edit').click()
  await expect(picture.layer).toBeVisible()

  // Cut out with two lines: one well inside the box, one around it.
  await option('mask').click()
  await option('mask-lines').click()
  await addPoints([
    { x: 70, y: 50 },
    { x: 170, y: 50 },
    { x: 170, y: 110 },
    { x: 70, y: 110 }
  ])
  await addPoints([
    { x: 50, y: 30 },
    { x: 190, y: 30 },
    { x: 190, y: 130 },
    { x: 50, y: 130 }
  ])
  await option('lines-cut').click()
  const places = [
    { x: 100, y: 80 },
    { x: 20, y: 80 },
    { x: 220, y: 20 }
  ]
  await expect.poll(() => maskAt(places)).toEqual([255, 0, 0])
  expect((await picture.history()).undo).toBe('Cut out with lines')

  // Paint on the mask, take it back, and do it again.
  await page.keyboard.press('b')
  await picture.setOption('size', 20)
  await picture.setOption('hardness', 100)
  await option('part').getByRole('button', { name: 'Mask', exact: true }).click()
  const hole = { x: 90, y: 80 }
  await picture.tap(hole)
  await expect.poll(() => maskAt([hole])).toEqual([0])
  await page.keyboard.press('ControlOrMeta+z')
  await expect.poll(() => maskAt([hole])).toEqual([255])
  await page.keyboard.press('ControlOrMeta+Shift+z')
  await expect.poll(() => maskAt([hole])).toEqual([0])

  // Take the hidden parts away for good. Painting then starts with a new mask.
  await option('mask').click()
  await option('mask-apply').click()
  await expect(option('part')).toHaveCount(0)
  await expect.poll(async () => (await picture.pixel(hole.x, hole.y))[3]).toBe(0)
  expect(await picture.pixel(150, 80)).toEqual(RED)
  await option('mask').click()
  await option('mask-from-all').click()
  await expect(option('part')).toBeVisible()
  const second = { x: 75, y: 100 }
  await picture.tap(second)
  await expect.poll(() => maskAt([second])).toEqual([0])
  await option('mode-done').click()
  await expect(picture.layer).toHaveCount(0)

  // Show it only inside the layer below, the left half.
  await selectNamed('Sun')
  await page.keyboard.press('ControlOrMeta+Shift+m')
  await expect.poll(async () => (await picture.history()).undo).toBe('Clip to layer below')
  const seen = [{ x: 100, y: 60 }, hole, second, { x: 150, y: 80 }, { x: 10, y: 10 }]
  const BLUE = [0, 0, 255, 255]
  const result = [RED, BLUE, BLUE, [0, 0, 0, 0], BLUE]
  expect(await exported(seen)).toEqual(result)

  // Save, close and open again.
  await page.keyboard.press('ControlOrMeta+s')
  await expect
    .poll(() => page.evaluate(() => window.openPencil?.getStore?.().hasUnsavedChanges()))
    .toBe(false)
  await page.getByTestId('tabbar-close').click()
  await expect(page.getByTestId('recent-files-home')).toBeVisible()
  await page.keyboard.press('ControlOrMeta+o')
  await picture.waitForInit()
  await expect.poll(() => selectNamed('Sun').catch(() => null)).not.toBeNull()
  expect(await exported(seen)).toEqual(result)

  // The mask is still one that can be changed, with the picture whole under it.
  await selectNamed('Sun')
  await option('edit-mask').click()
  await expect(picture.layer).toBeVisible()
  await expect.poll(() => maskAt([second, { x: 150, y: 80 }])).toEqual([0, 255])
  await option('part').getByRole('button', { name: 'Picture', exact: true }).click()
  await expect.poll(() => picture.pixel(second.x, second.y)).toEqual(RED)
})
