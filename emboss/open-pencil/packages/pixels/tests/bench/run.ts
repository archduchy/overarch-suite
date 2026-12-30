import { applyEdit } from '#pixels/edit'
import { bucketFill, fillPixels } from '#pixels/fill/fill'
import { gradientFill } from '#pixels/fill/gradient'
import { featherMask, smoothMask } from '#pixels/mask/feather'
import { growMask } from '#pixels/mask/grow'
import { outlineOf } from '#pixels/mask/outline'
import { ellipseMask } from '#pixels/mask/shapes'
import { colorRangeMask, wandMask } from '#pixels/mask/wand'
import { PNGWriter, encodePNG } from '#pixels/png/encode'
import type { Brush } from '#pixels/stroke/brush'
import { SplitStroke } from '#pixels/stroke/split-stroke'
import { Stroke } from '#pixels/stroke/stroke'
import { TileGrid } from '#pixels/tiles'
import type { AffineMatrix } from '#pixels/transform/matrix'
import { Transform } from '#pixels/transform/transform'
import { encodeInBackground } from '#pixels/worker/background'

import { photoGrid } from '../helpers'
import { withWorkers } from '../worker/pool'

/**
 * How long the engine takes on a 4000 x 4000 picture: `bun run bench`. Every number is the
 * middle of five runs in milliseconds; for frames, the middle and the 95th of a hundred.
 */
const SIDE = 4000
const WORKERS = 4

const at = (times: number[], share: number) =>
  times.toSorted((a, b) => a - b)[Math.floor((times.length - 1) * share)]
const say = (name: string, text: string) => process.stdout.write(`${name.padEnd(52)} ${text}\n`)

async function measure(name: string, run: () => unknown): Promise<void> {
  const times: number[] = []
  for (let i = 0; i < 5; i++) {
    const start = performance.now()
    await run()
    times.push(performance.now() - start)
  }
  say(name, `${at(times, 0.5).toFixed(0)} ms`)
}

const grid = photoGrid(SIDE, SIDE, false)
const round = ellipseMask(SIDE, SIDE, { x0: 100, y0: 100, x1: 3900, y1: 3900 })
const plain = new TileGrid(SIDE, SIDE)
applyEdit(plain, fillPixels(plain, { color: [255, 255, 255], opacity: 1 }), 'redo')

/** A pen that moves about 40 pixels each frame, in a wide curve. */
const pen = (i: number) => ({ x: 400 + i * 32, y: 2000 + 900 * Math.sin(i / 16) })

async function brushes(size: number, scale: number, width: number, height: number, spacing = 0.1) {
  const brush: Brush = {
    size,
    hardness: 0,
    flow: 0.8,
    opacity: 1,
    spacing,
    color: [200, 40, 90]
  }
  const name = `${size} px, ${width} x ${height} at ${scale * 100} %, spacing ${spacing * 100} %`
  await withWorkers(WORKERS, async (pool) => {
    const level = photoGrid(SIDE * scale, SIDE * scale, false)
    const x0 = Math.max(0, (SIDE * scale - width) / 2)
    const y0 = Math.max(0, (SIDE * scale - height) / 2)
    const view = { x0, y0, x1: x0 + width, y1: y0 + height }
    // The first stroke warms the code up, the second is measured.
    for (const counts of [false, true]) {
      const frames: number[] = []
      const stroke = new SplitStroke(grid, brush, null, pool, { level, scale, view })
      for (let i = 0; i < 100; i++) {
        const start = performance.now()
        const { x, y } = pen(i)
        stroke.add(x, y)
        const drawn = stroke.flush()
        const spent = performance.now() - start
        // With a big brush many frames have nothing new; they would only flatter the numbers.
        if (drawn.size > 0) frames.push(spent)
        // A real screen leaves the workers the rest of the frame.
        await Bun.sleep(Math.max(0, 16 - spent))
      }
      let more = 0
      while (stroke.unfinished) {
        stroke.flush()
        more++
      }
      const start = performance.now()
      await stroke.finish()
      const finish = performance.now() - start
      stroke.endPreview()
      if (!counts) continue
      say(
        name,
        `${frames.length} busy frames: middle ${at(frames, 0.5).toFixed(1)}, 95th ${at(frames, 0.95).toFixed(1)}, ` +
          `worst ${at(frames, 1).toFixed(1)} ms; ${more} frames to catch up; ` +
          `full size after the pen is up ${finish.toFixed(0)} ms`
      )
    }
  })
  const slow = grid.clone()
  const start = performance.now()
  const stroke = new Stroke(slow, brush)
  for (let i = 0; i < 100; i++) stroke.add(pen(i).x, pen(i).y)
  stroke.finish()
  say(`${size} px, the slow way`, `${((performance.now() - start) / 100).toFixed(1)} ms a frame`)
}

const only = process.argv[2] ?? ''
if (only !== 'rest') {
  for (const size of [1000, 2000]) {
    await brushes(size, 1, 1920, 1080)
    await brushes(size, 1, 2560, 1440)
    await brushes(size, 0.25, 1920, 1080)
    await brushes(size, 1, 2560, 1440, 0.02)
  }
}
if (only !== 'brush') {
  await measure('fill everything', () => fillPixels(grid, { color: [9, 9, 9], opacity: 1 }))
  await measure('fill a circle, half see-through', () =>
    fillPixels(grid, { color: [9, 9, 9], opacity: 0.5 }, round)
  )
  await measure('bucket on a plain picture', () =>
    bucketFill(plain, 9, 9, { color: [9, 9, 9], opacity: 1 }, { tolerance: 20 })
  )
  for (const shape of ['line', 'circle', 'angle'] as const) {
    await measure(`gradient, ${shape}`, () =>
      gradientFill(grid, {
        shape,
        from: { x: 500, y: 500 },
        to: { x: 3500, y: 3000 },
        stops: [
          { at: 0, color: [0, 0, 0], alpha: 1 },
          { at: 1, color: [255, 200, 90], alpha: 0 }
        ],
        opacity: 1
      })
    )
  }
  await measure('select a circle', () =>
    ellipseMask(SIDE, SIDE, { x0: 100, y0: 100, x1: 3900, y1: 3900 })
  )
  await measure('wand on a plain picture', () => wandMask(plain, 9, 9, { tolerance: 0 }))
  await measure('colour range on a photo', () => colorRangeMask(grid, [[120, 90, 60]], 80))
  await measure('feather by 5', () => featherMask(round, 5))
  await measure('feather by 100', () => featherMask(round, 100))
  await measure('smooth by 5', () => smoothMask(round, 5))
  await measure('grow by 20', () => growMask(round, 20))
  await measure('outline of a circle', () => outlineOf(round))
  const c = Math.cos(0.4)
  const s = Math.sin(0.4)
  const cases: [string, AffineMatrix][] = [
    ['moved by whole pixels', [1, 0, 0, 1, 33, -20]],
    ['turned', [c, s, -s, c, 500, -300]],
    ['to 40 %', [0.4, 0, 0, 0.4, 700, 700]]
  ]
  for (const [name, matrix] of cases) {
    const transform = new Transform(grid, round, false)
    await measure(`transform a circle, ${name}`, () => transform.preview(matrix, 'smooth'))
    transform.cancel()
  }
  await measure('PNG in one go', () => encodePNG(grid))
  await withWorkers(WORKERS, async (pool) => {
    await measure(`PNG with ${WORKERS} workers`, () =>
      encodeInBackground(pool, new PNGWriter(), grid)
    )
  })
}
