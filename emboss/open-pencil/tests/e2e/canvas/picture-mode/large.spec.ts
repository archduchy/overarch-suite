import { writeFile } from 'node:fs/promises'

import type { Vector } from '@open-pencil/scene-graph/primitives'

import { expect, test } from '#tests/e2e/fixtures'
import { readProbe } from '#tests/helpers/performance/probe'
import { watchBlocks } from '#tests/helpers/picture-mode/blocks'
import { PictureDriver, PLACE } from '#tests/helpers/picture-mode/driver'

/** 24 megapixels. */
const SIZE = { width: 6000, height: 4000 }
const SHOWN = { width: 480, height: 320 }

let picture: PictureDriver

test.beforeEach(async ({ page }) => {
  picture = new PictureDriver(page)
  await picture.start()
})

test.afterEach(() => picture.assertNoErrors())

const option = (name: string) => picture.page.getByTestId(`picture-${name}`)

const maskAt = (points: Vector[]) =>
  picture.page.evaluate((at) => {
    const mask = window.openPencil?.getStore?.()?.pictures.session?.recipes.mask
    return at.map(({ x, y }) => mask?.at(x, y) ?? null)
  }, points)

/** A layer with a picture as large and as uneven as a photo: colors that run, and fine grain. */
const addPhoto = () =>
  picture.page.evaluate(
    async ({ size, shown, place }) => {
      const store = window.openPencil?.getStore?.()
      if (!store) throw new Error('Editor unavailable')
      const canvas = new OffscreenCanvas(size.width, size.height)
      const context = canvas.getContext('2d')
      if (!context) throw new Error('No canvas')
      const ground = context.createLinearGradient(0, 0, size.width, size.height)
      ground.addColorStop(0, '#305a86')
      ground.addColorStop(1, '#c8b08a')
      context.fillStyle = ground
      context.fillRect(0, 0, size.width, size.height)
      const grain = context.createImageData(256, 256)
      let seed = 7
      for (let index = 0; index < grain.data.length; index++) {
        seed = (seed * 16807) % 2147483647
        grain.data[index] = index % 4 === 3 ? 30 : seed % 256
      }
      const tile = new OffscreenCanvas(256, 256)
      tile.getContext('2d')?.putImageData(grain, 0, 0)
      const pattern = context.createPattern(tile, 'repeat')
      if (!pattern) throw new Error('No pattern')
      context.fillStyle = pattern
      context.fillRect(0, 0, size.width, size.height)
      const blob = await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.92 })
      const imageHash = store.storeImage(new Uint8Array(await blob.arrayBuffer()))
      const node = store.graph.createNode('RECTANGLE', store.state.currentPageId, {
        ...place,
        ...shown,
        fills: [
          {
            type: 'IMAGE',
            color: { r: 0, g: 0, b: 0, a: 1 },
            opacity: 1,
            visible: true,
            imageHash,
            imageScaleMode: 'FILL'
          }
        ]
      })
      store.select([node.id])
    },
    { size: SIZE, shown: SHOWN, place: PLACE }
  )

test('a mask on 24 megapixels: added, painted on, taken back, and cut with two lines', async ({
  page
}, info) => {
  test.slow()
  await addPhoto()
  const blocks: Record<string, number[]> = {}
  const during = async (step: string, run: () => Promise<void>) => {
    const started = performance.now()
    blocks[step] = await readProbe(await watchBlocks(page), async () => {
      await run()
      // What the step leaves to do in the background belongs to it.
      await page.evaluate(() => window.openPencil?.getStore?.().pictures.settled())
    })
    blocks[step].unshift(Math.round(performance.now() - started))
  }
  const middle = { x: 3000, y: 2000 }

  await during('open', async () => {
    await option('edit').click()
    await expect(picture.layer).toBeVisible()
  })
  await during('add the mask', async () => {
    await option('mask').click()
    await option('mask-from-all').click()
    await expect(option('part')).toBeVisible()
  })
  await page.keyboard.press('b')
  await picture.setOption('size', 400)
  await during('paint on it', async () => {
    await picture.stroke([
      { x: 1500, y: 2000 },
      { x: 3000, y: 2000 },
      { x: 4500, y: 2600 }
    ])
    await expect.poll(() => maskAt([middle])).toEqual([0])
  })
  await during('undo', async () => {
    await page.keyboard.press('ControlOrMeta+z')
    await expect.poll(() => maskAt([middle])).toEqual([255])
  })
  await during('cut out with two lines', async () => {
    await option('mask').click()
    await option('mask-lines').click()
    const inner = [
      { x: 1500, y: 1000 },
      { x: 4500, y: 1000 },
      { x: 4500, y: 3000 },
      { x: 1500, y: 3000 }
    ]
    const outer = [
      { x: 1200, y: 700 },
      { x: 4800, y: 700 },
      { x: 4800, y: 3300 },
      { x: 1200, y: 3300 }
    ]
    for (const line of [inner, outer]) {
      for (const point of line) await picture.tap(point)
      await page.keyboard.press('Enter')
    }
    await option('lines-cut').click()
    await page.getByRole('alertdialog').getByRole('button', { name: 'Replace' }).click()
    await expect(option('lines-options')).toHaveCount(0, { timeout: 60_000 })
    await expect
      .poll(() => maskAt([middle, { x: 100, y: 100 }]), { timeout: 60_000 })
      .toEqual([255, 0])
  })
  await during('leave', async () => {
    await option('mode-done').click()
    await expect(picture.layer).toHaveCount(0)
  })
  const report = Object.entries(blocks).map(
    ([step, [whole, ...found]]) => `${step}: ${whole} ms, blocks ${found.join(' ') || 'none'}`
  )
  await writeFile(info.outputPath('blocks.txt'), report.join('\n'))
})
