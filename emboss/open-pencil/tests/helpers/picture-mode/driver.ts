import type { Vector } from '@open-pencil/scene-graph/primitives'

import type * as ThemeModule from '@/app/shell/theme'

import { expect } from '#tests/e2e/fixtures'
import { CanvasHelper } from '#tests/helpers/canvas'
import { readScenePixels } from '#tests/helpers/canvas/pixels'
import { pageModule } from '#tests/helpers/runner/browser/handle'

/** What a picture layer of a test looks like; its pixels are white, or colored squares. */
export interface TestPicture {
  width: number
  height: number
  /** How large it lies on the page; its own size without. The picture fills it and is cut off. */
  shown?: { width: number; height: number }
  /** The picture is pulled to the shape of its layer instead of being cut off. */
  stretched?: boolean
  rotation?: number
  /** Single pixels of another color. */
  dots?: { x: number; y: number; color: string }[]
}

/** Where test pictures lie on the page, clear of the bars around the canvas. */
export const PLACE = { x: 260, y: 220 }

export interface PenEvent extends Vector {
  pressure?: number
  /** Places the pen was at since the last event, in pixels of the picture, as `x` and `y`. */
  between?: (Vector & { pressure?: number })[]
}

/** Drives picture mode in the page. Points are pixels of the open picture. */
export class PictureDriver extends CanvasHelper {
  async start() {
    await this.page.goto('/?test')
    await this.waitForInit()
    await this.setView({ panX: 0, panY: 0, zoom: 1 })
  }

  /** Switches the app's look as its own menu does. */
  async setTheme(theme: 'dark' | 'light') {
    const module = await pageModule<typeof ThemeModule>(this.page, '/src/app/shell/theme.ts')
    await module.evaluate(async ({ useAppTheme }, value) => useAppTheme().setTheme(value), theme)
    await this.page.waitForFunction(
      (value) => document.documentElement.dataset.theme === value,
      theme
    )
  }

  /** Adds a layer with a picture and selects it. */
  async addPicture(picture: TestPicture): Promise<string> {
    const id = await this.page.evaluate(
      async ({ width, height, shown, stretched, rotation, dots, place }) => {
        const store = window.openPencil?.getStore?.()
        if (!store) throw new Error('Editor unavailable')
        const canvas = new OffscreenCanvas(width, height)
        const context = canvas.getContext('2d')
        if (!context) throw new Error('No canvas')
        context.fillStyle = '#ffffff'
        context.fillRect(0, 0, width, height)
        for (const { x, y, color } of dots ?? []) {
          context.fillStyle = color
          context.fillRect(x, y, 1, 1)
        }
        const blob = await canvas.convertToBlob({ type: 'image/png' })
        const whole = { m00: 1, m01: 0, m02: 0, m10: 0, m11: 1, m12: 0 }
        const imageHash = store.storeImage(new Uint8Array(await blob.arrayBuffer()))
        const node = store.graph.createNode('RECTANGLE', store.state.currentPageId, {
          ...place,
          width: shown?.width ?? width,
          height: shown?.height ?? height,
          rotation: rotation ?? 0,
          fills: [
            {
              type: 'IMAGE',
              color: { r: 0, g: 0, b: 0, a: 1 },
              opacity: 1,
              visible: true,
              imageHash,
              imageScaleMode: stretched ? 'CROP' : 'FILL',
              imageTransform: stretched ? whole : undefined
            }
          ]
        })
        store.select([node.id])
        store.undo.clear()
        return node.id
      },
      { ...picture, place: PLACE }
    )
    await this.waitForRender()
    return id
  }

  /** Adds a picture and opens it with its button. */
  async openPicture(picture: TestPicture) {
    const id = await this.addPicture(picture)
    await this.page.getByTestId('picture-edit').click()
    await expect(this.layer).toBeVisible()
    return id
  }

  get layer() {
    return this.page.getByTestId('picture-mode-canvas')
  }

  /** The picture's pixels as the session holds them. */
  pixels(points: readonly Vector[]): Promise<number[][]> {
    return this.page.evaluate((at) => {
      const session = window.openPencil?.getStore?.()?.pictures.session
      if (!session) throw new Error('No picture is open')
      return at.map(({ x, y }) => [...session.colorAt(x, y)])
    }, points)
  }

  async pixel(x: number, y: number): Promise<number[]> {
    return (await this.pixels([{ x, y }]))[0]
  }

  /** How many pixels are darker than half, in the whole picture. */
  darkPixels(): Promise<number> {
    return this.page.evaluate(() => {
      const session = window.openPencil?.getStore?.()?.pictures.session
      if (!session) throw new Error('No picture is open')
      let dark = 0
      for (let y = 0; y < session.height; y++) {
        for (let x = 0; x < session.width; x++) {
          const [red, , , alpha] = session.colorAt(x, y)
          if (alpha > 127 && red < 128) dark++
        }
      }
      return dark
    })
  }

  /** Where the middle of a pixel lies in the window, not rounded. */
  spot({ x, y }: Vector): Promise<Vector> {
    return this.page.evaluate(
      (pixel) => {
        const store = window.openPencil?.getStore?.()
        const session = store?.pictures.session
        const canvas = document.querySelector('[data-test-id="scene-canvas-element"]')
        if (!store || !session || !canvas) throw new Error('No picture is open')
        const at = session.toCanvas({ x: pixel.x + 0.5, y: pixel.y + 0.5 })
        const { left, top } = canvas.getBoundingClientRect()
        const { panX, panY, zoom } = store.state
        return { x: left + panX + at.x * zoom, y: top + panY + at.y * zoom }
      },
      { x, y }
    )
  }

  /** What the canvas shows in the middle of a pixel, in sRGB. */
  async shown(points: readonly Vector[]): Promise<number[][]> {
    const box = await this.page.getByTestId('scene-canvas-element').boundingBox()
    if (!box) throw new Error('No canvas')
    const spots = await Promise.all(points.map((point) => this.spot(point)))
    return readScenePixels(
      this.page,
      spots.map(({ x, y }) => ({ x: x - box.x, y: y - box.y }))
    )
  }

  async moveTo(pixel: Vector, steps = 1) {
    const { x, y } = await this.spot(pixel)
    await this.page.mouse.move(x, y, { steps })
  }

  /** A stroke or drag with the mouse, through every point. */
  async stroke(points: readonly Vector[], button: 'left' | 'right' = 'left') {
    const [first, ...rest] = points
    await this.moveTo(first)
    await this.page.mouse.down({ button })
    for (const point of rest) await this.moveTo(point, 5)
    await this.page.mouse.up({ button })
  }

  async tap(pixel: Vector) {
    await this.stroke([pixel])
  }

  /** A stroke whose events a script makes, as only so a pen can say what it did in between. */
  async penStroke(events: readonly PenEvent[], { type = 'pen', id = 70 } = {}) {
    const placed = await Promise.all(
      events.map(async ({ between = [], ...event }) => ({
        ...(await this.spot(event)),
        pressure: event.pressure ?? 1,
        between: await Promise.all(
          between.map(async (point) => ({
            ...(await this.spot(point)),
            pressure: point.pressure ?? 1
          }))
        )
      }))
    )
    await this.page.evaluate(
      ({ placed, pointerType, pointerId }) => {
        const canvas = document.querySelector('[data-test-id="picture-mode-canvas"]')
        if (!canvas) throw new Error('No picture is open')
        const make = (name: string, at: { x: number; y: number; pressure: number }) => ({
          name,
          init: {
            pointerId,
            pointerType,
            isPrimary: true,
            clientX: at.x,
            clientY: at.y,
            pressure: at.pressure,
            button: name === 'pointermove' ? -1 : 0,
            buttons: name === 'pointerup' ? 0 : 1,
            bubbles: true,
            cancelable: true
          }
        })
        placed.forEach((at, index) => {
          const { name, init } = make(index === 0 ? 'pointerdown' : 'pointermove', at)
          const coalescedEvents = [...at.between, at].map(
            (point) => new PointerEvent('pointermove', make('pointermove', point).init)
          )
          const gathered = index > 0 && at.between.length > 0 ? { coalescedEvents } : {}
          canvas.dispatchEvent(new PointerEvent(name, { ...init, ...gathered }))
        })
        const last = placed[placed.length - 1]
        const { name, init } = make('pointerup', { ...last, pressure: 0 })
        canvas.dispatchEvent(new PointerEvent(name, init))
      },
      { placed, pointerType: type, pointerId: id }
    )
  }

  /** What the undo and redo of the editor would do, by name. */
  history(): Promise<{ undo: string | null; redo: string | null }> {
    return this.page.evaluate(() => {
      const undo = window.openPencil?.getStore?.()?.undo
      return { undo: undo?.undoLabel ?? null, redo: undo?.redoLabel ?? null }
    })
  }

  tool(name: string) {
    return this.page.getByTestId(`picture-tool-${name}`)
  }

  view(): Promise<{ panX: number; panY: number; zoom: number }> {
    return this.page.evaluate(() => {
      const store = window.openPencil?.getStore?.()
      if (!store) throw new Error('Editor unavailable')
      const { panX, panY, zoom } = store.state
      return { panX, panY, zoom }
    })
  }

  /** Sets a number of the options row by typing it. */
  async setOption(name: string, value: number) {
    const field = this.page.getByTestId(`picture-option-${name}`)
    await field.click()
    await this.page.keyboard.press('ControlOrMeta+a')
    await this.page.keyboard.type(String(value))
    await this.page.keyboard.press('Enter')
    await this.layer.focus()
  }
}
