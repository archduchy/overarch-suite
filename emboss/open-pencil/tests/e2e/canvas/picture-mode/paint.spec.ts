import type { Page } from '@playwright/test'

import type { Vector } from '@open-pencil/scene-graph/primitives'

import { expect, test } from '#tests/e2e/fixtures'
import { readScenePixels } from '#tests/helpers/canvas/pixels'
import { PictureDriver } from '#tests/helpers/picture-mode/driver'

const BLACK = [0, 0, 0, 255]
const WHITE = [255, 255, 255, 255]

let picture: PictureDriver

test.beforeEach(async ({ page }) => {
  picture = new PictureDriver(page)
  await picture.start()
})

test.afterEach(() => picture.assertNoErrors())

test('the mouse paints into the picture and onto the canvas, and undo takes it back', async () => {
  await picture.openPicture({ width: 240, height: 160 })
  const points = [
    { x: 120, y: 80 },
    { x: 120, y: 140 }
  ]
  expect(await picture.shown(points)).toEqual([WHITE, WHITE])
  await picture.stroke([
    { x: 60, y: 80 },
    { x: 180, y: 80 }
  ])
  expect(await picture.pixels(points)).toEqual([BLACK, WHITE])
  expect(await picture.shown(points)).toEqual([BLACK, WHITE])
  expect(await picture.history()).toEqual({ undo: 'Paint', redo: null })
  await picture.undo()
  expect(await picture.pixels(points)).toEqual([WHITE, WHITE])
  expect(await picture.shown(points)).toEqual([WHITE, WHITE])
  await picture.redo()
  expect(await picture.pixels(points)).toEqual([BLACK, WHITE])
  expect(await picture.shown(points)).toEqual([BLACK, WHITE])
})

/** How far from `middle` the dark line of the brush's circle reaches, along and across `angle`. */
const tipReach = (page: Page, middle: Vector, angle: number) =>
  page.evaluate(
    ({ x, y, cos, sin }) => {
      const canvas = document.querySelector<HTMLCanvasElement>(
        '[data-test-id="picture-mode-canvas"]'
      )
      const context = canvas?.getContext('2d')
      if (!canvas || !context) return null
      const { left, top } = canvas.getBoundingClientRect()
      const { data, width, height } = context.getImageData(0, 0, canvas.width, canvas.height)
      const reach = { along: 0, across: 0 }
      for (let row = 0; row < height; row++) {
        for (let column = 0; column < width; column++) {
          const at = (row * width + column) * 4
          if (data[at + 3] < 200 || data[at] > 100) continue
          const dx = (column + 0.5) / devicePixelRatio + left - x
          const dy = (row + 0.5) / devicePixelRatio + top - y
          reach.along = Math.max(reach.along, Math.abs(dx * cos + dy * sin))
          reach.across = Math.max(reach.across, Math.abs(dy * cos - dx * sin))
        }
      }
      return reach
    },
    { ...middle, cos: Math.cos(angle), sin: Math.sin(angle) }
  )

async function paintTurned(
  page: Page,
  { panX, panY, zoom }: { panX: number; panY: number; zoom: number }
) {
  const angle = Math.PI / 6
  await picture.openPicture({
    width: 100,
    height: 100,
    shown: { width: 300, height: 150 },
    stretched: true,
    rotation: 30
  })
  await picture.setView({ panX, panY, zoom })
  await picture.setOption('size', 10)
  await picture.setOption('hardness', 100)
  const near = await picture.spot({ x: 60, y: 45 })
  const pointer = { x: Math.round(near.x), y: Math.round(near.y) }
  await page.mouse.move(pointer.x, pointer.y)

  // The brush's circle is 10 pixels wide, each 3 wide and 1.5 high on the page.
  const [halfAlong, halfAcross] = [15 * zoom, 7.5 * zoom]
  await expect.poll(() => tipReach(page, pointer, angle)).not.toEqual({ along: 0, across: 0 })
  const reach = await tipReach(page, pointer, angle)
  expect(Math.abs((reach?.along ?? 0) - halfAlong)).toBeLessThan(1)
  expect(Math.abs((reach?.across ?? 0) - halfAcross)).toBeLessThan(1)

  await page.mouse.down()
  await page.mouse.up()
  // What the canvas shows is dark up to the circle and white past it. The colors of neighbors run together at the edge.
  const box = await page.getByTestId('scene-canvas-element').boundingBox()
  const at = (along: number, across: number) => ({
    x: pointer.x - (box?.x ?? 0) + along * Math.cos(angle) - across * Math.sin(angle),
    y: pointer.y - (box?.y ?? 0) + along * Math.sin(angle) + across * Math.cos(angle)
  })
  const around = (steps: number) => {
    const [along, across] = [halfAlong + steps * 3 * zoom, halfAcross + steps * 1.5 * zoom]
    return [at(along, 0), at(-along, 0), at(0, across), at(0, -across)]
  }
  // Off the canvas, whose own cursor would lie over the pixels read.
  await page.mouse.move(2, 2)
  expect(await readScenePixels(page, [at(0, 0), ...around(-1.5)])).toEqual([
    BLACK,
    BLACK,
    BLACK,
    BLACK,
    BLACK
  ])
  expect(await readScenePixels(page, around(1.5))).toEqual([WHITE, WHITE, WHITE, WHITE])
}

for (const { scale, zoom, panX, panY } of [
  { scale: 1, zoom: 1, panX: 0, panY: 0 },
  { scale: 1.5, zoom: 1.7, panX: -150, panY: -100 },
  { scale: 2, zoom: 0.8, panX: 60, panY: 40 }
]) {
  test.describe(`at zoom ${zoom} on a screen of scale ${scale}`, () => {
    test.use({ deviceScaleFactor: scale })

    test('a turned and stretched picture is painted where the pointer is', ({ page }) =>
      paintTurned(page, { panX, panY, zoom }))
  })
}

test('a pen paints every place it was at, as thick as it presses', async () => {
  await picture.openPicture({ width: 240, height: 160 })
  await picture.setOption('hardness', 100)
  // One event whose gathered places go down and up again: the straight way would miss them.
  await picture.penStroke([
    { x: 20, y: 40 },
    {
      x: 120,
      y: 40,
      between: [
        { x: 40, y: 80 },
        { x: 70, y: 110 },
        { x: 100, y: 80 }
      ]
    }
  ])
  expect(await picture.pixel(70, 109)).toEqual(BLACK)
  expect(await picture.pixel(70, 40)).toEqual(WHITE)
  const thickness = async (x: number) => {
    const column = Array.from({ length: 160 }, (_, y) => ({ x, y }))
    return (await picture.pixels(column)).filter(([red]) => red < 128).length
  }
  await picture.penStroke([
    { x: 160, y: 20, pressure: 0.2 },
    { x: 180, y: 20, pressure: 0.2 },
    { x: 230, y: 20, pressure: 0.2 }
  ])
  await picture.penStroke([
    { x: 160, y: 120, pressure: 1 },
    { x: 180, y: 120, pressure: 1 },
    { x: 230, y: 120, pressure: 1 }
  ])
  const both = await thickness(200)
  await picture.undo()
  const light = await thickness(200)
  expect(light).toBeGreaterThan(1)
  expect(light).toBeLessThan(8)
  expect(both - light).toBeGreaterThan(17)
})

test('a pen the browser itself reports paints with its pressure', async ({ page }) => {
  await picture.openPicture({ width: 240, height: 160 })
  await picture.setOption('hardness', 100)
  const session = await page.context().newCDPSession(page)
  const send = async (type: string, x: number, force: number) => {
    const at = await picture.spot({ x, y: 80 })
    await session.send('Input.dispatchMouseEvent', {
      type: type as 'mousePressed',
      ...at,
      button: 'left',
      buttons: type === 'mouseReleased' ? 0 : 1,
      clickCount: type === 'mouseMoved' ? 0 : 1,
      pointerType: 'pen',
      force
    })
  }
  await send('mousePressed', 40, 0.3)
  for (const x of [60, 80, 100, 120, 140, 160]) await send('mouseMoved', x, 0.3)
  await send('mouseReleased', 160, 0)
  const column = Array.from({ length: 160 }, (_, y) => ({ x: 100, y }))
  const dark = (await picture.pixels(column)).filter(([red]) => red < 128).length
  expect(dark).toBeGreaterThan(2)
  expect(dark).toBeLessThan(12)
})

test('far in, every pixel keeps its hard edge', async () => {
  await picture.openPicture({
    width: 40,
    height: 30,
    dots: [
      { x: 10, y: 10, color: '#ff0000' },
      { x: 11, y: 11, color: '#0000ff' }
    ]
  })
  await picture.setView({ panX: 260 - 260 * 16, panY: 220 - 220 * 16, zoom: 16 })
  const near = 0.45
  const points = [
    { x: 10 - near, y: 10 - near },
    { x: 10 + near, y: 10 + near },
    { x: 11 - near, y: 11 - near },
    { x: 11 + near, y: 11 + near },
    { x: 11 - near, y: 10 },
    { x: 9 + near, y: 10 }
  ]
  const [RED, BLUE] = [
    [255, 0, 0, 255],
    [0, 0, 255, 255]
  ]
  expect(await picture.shown(points)).toEqual([RED, RED, BLUE, BLUE, WHITE, WHITE])
})

test('Shift draws straight lines, and Alt picks a color to paint with', async ({ page }) => {
  await picture.openPicture({
    width: 240,
    height: 160,
    dots: [{ x: 200, y: 20, color: '#22aa66' }]
  })
  await picture.setOption('size', 6)
  await page.keyboard.down('Shift')
  await picture.stroke([
    { x: 20, y: 40 },
    { x: 60, y: 44 },
    { x: 120, y: 70 }
  ])
  await page.keyboard.up('Shift')
  expect(await picture.pixel(118, 40)).toEqual(BLACK)
  expect(await picture.pixel(118, 68)).toEqual(WHITE)
  // A click with Shift goes on from where the last stroke ended.
  await page.keyboard.down('Shift')
  await picture.tap({ x: 120, y: 140 })
  await page.keyboard.up('Shift')
  expect(await picture.pixel(120, 90)).toEqual(BLACK)

  await page.keyboard.down('Alt')
  await picture.tap({ x: 200, y: 20 })
  await page.keyboard.up('Alt')
  await picture.tap({ x: 60, y: 120 })
  expect(await picture.pixel(60, 120)).toEqual([0x22, 0xaa, 0x66, 255])
})

test('pencil, eraser, bucket and gradient', async ({ page }) => {
  await picture.openPicture({ width: 120, height: 80 })
  await page.keyboard.press('Shift+b')
  await expect(picture.tool('pencil')).toHaveAttribute('aria-pressed', 'true')
  await picture.stroke([
    { x: 10, y: 10 },
    { x: 30, y: 10 }
  ])
  // One pixel wide, with nothing soft beside it.
  expect(await picture.darkPixels()).toBe(21)
  expect(
    await picture.pixels([
      { x: 20, y: 9 },
      { x: 20, y: 10 },
      { x: 20, y: 11 }
    ])
  ).toEqual([WHITE, BLACK, WHITE])
  await page.keyboard.press('e')
  await picture.tap({ x: 60, y: 40 })
  expect((await picture.pixel(60, 40))[3]).toBe(0)
  await page.keyboard.press('g')
  await picture.tap({ x: 110, y: 70 })
  expect(await picture.pixel(100, 60)).toEqual(BLACK)
  expect((await picture.pixel(60, 40))[3]).toBe(0)
  await page.keyboard.press('Shift+g')
  await picture.stroke([
    { x: 0, y: 40 },
    { x: 119, y: 40 }
  ])
  const [left, middle, right] = await picture.pixels([
    { x: 1, y: 60 },
    { x: 60, y: 60 },
    { x: 118, y: 60 }
  ])
  expect(left[0]).toBeLessThan(10)
  expect(Math.abs(middle[0] - 128)).toBeLessThan(12)
  expect(right[0]).toBeGreaterThan(245)
})

test('fingers paint, and two of them move the view without painting', async ({ page }) => {
  await picture.openPicture({ width: 240, height: 160 })
  await picture.penStroke(
    [
      { x: 40, y: 80, pressure: 0.1 },
      { x: 120, y: 80, pressure: 0.1 }
    ],
    { type: 'touch', id: 5 }
  )
  expect(await picture.pixel(80, 80)).toEqual(BLACK)
  const painted = await picture.darkPixels()
  const before = await picture.view()
  const [a, b] = await Promise.all([
    picture.spot({ x: 80, y: 120 }),
    picture.spot({ x: 160, y: 120 })
  ])
  await page.evaluate(
    ({ a, b }) => {
      const canvas = document.querySelector('[data-test-id="picture-mode-canvas"]')
      if (!canvas) throw new Error('No picture is open')
      const send = (name: string, pointerId: number, { x, y }: Vector) =>
        canvas.dispatchEvent(
          new PointerEvent(name, {
            pointerId,
            pointerType: 'touch',
            isPrimary: pointerId === 11,
            clientX: x,
            clientY: y,
            button: name === 'pointermove' ? -1 : 0,
            buttons: name === 'pointerup' ? 0 : 1,
            bubbles: true,
            cancelable: true
          })
        )
      send('pointerdown', 11, a)
      send('pointerdown', 12, b)
      send('pointermove', 11, { x: a.x - 40, y: a.y })
      send('pointermove', 12, { x: b.x + 40, y: b.y })
      send('pointerup', 11, { x: a.x - 40, y: a.y })
      send('pointerup', 12, { x: b.x + 40, y: b.y })
    },
    { a, b }
  )
  const after = await picture.view()
  expect(after.zoom).toBeCloseTo(before.zoom * 2, 1)
  expect(await picture.darkPixels()).toBe(painted)
})
