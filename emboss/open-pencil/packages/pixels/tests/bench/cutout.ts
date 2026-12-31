import { bleedEdges } from '#pixels/color/bleed'
import { EdgeLasso } from '#pixels/cutout/edge-lasso'
import { removeFringe } from '#pixels/cutout/fringe'
import { applyLayerMask, layerMask, maskTileOf, shownMask } from '#pixels/cutout/layer-mask'
import { WHITE_MATTE, colorToAlpha, removeMatte } from '#pixels/cutout/matte'
import { QuickSelection } from '#pixels/cutout/quick-selection'
import { refineMask, refineTile } from '#pixels/cutout/refine'
import { LayerStack, type StackLayer } from '#pixels/cutout/stack'
import { contentBox, cropPixels } from '#pixels/cutout/trim'
import { TwoLineCutout } from '#pixels/cutout/two-lines'
import { applyEdit } from '#pixels/edit'
import { alphaFromMask } from '#pixels/mask/alpha'
import { featherMask } from '#pixels/mask/feather'
import { ellipseMask } from '#pixels/mask/shapes'
import { keyOf } from '#pixels/tiles'

import { oval, scene } from '../cutout/scenes'
import { photoGrid } from '../helpers'

/** Milliseconds on a 4000 x 4000 picture and for one tile: the middle of three runs. */
const SIDE = 4000
const say = (name: string, text: string) => process.stdout.write(`${name.padEnd(52)} ${text}\n`)

function measure(name: string, run: (turn: number) => unknown, times = 3): void {
  const taken: number[] = []
  for (let i = 0; i < times; i++) {
    const start = performance.now()
    run(i)
    taken.push(performance.now() - start)
  }
  taken.sort((a, b) => a - b)
  const slow = times > 10 ? `, slowest 5 %: ${taken[Math.floor(times * 0.95)].toFixed(1)}` : ''
  say(name, `${taken[times >> 1].toFixed(1)}${slow}`)
}

const round = ellipseMask(SIDE, SIDE, { x0: 300, y0: 300, x1: 3700, y1: 3700 })
const soft = featherMask(round, 2)
const photo = scene(soft, [180, 90, 60], [60, 110, 150], 5, 30)
const cut = photo.clone()
applyEdit(cut, alphaFromMask(cut, soft), 'redo')
/** A tile the edge runs through. */
const edge = keyOf(1, 7)
const mask = layerMask(round, { feather: 20 })

measure('mask with feather 20, whole', () => shownMask(mask))
measure('mask with feather 20, tile', () => maskTileOf(mask, edge), 15)
measure('mask applied for good, whole', () => applyLayerMask(photo, layerMask(round)))
const layers: StackLayer[] = [
  { content: photo },
  { content: cut, mask },
  { content: photoGrid(SIDE, SIDE), clipped: true, blend: 'MULTIPLY', opacity: 0.5 },
  { content: photo, clipped: true, mask: layerMask(round), opacity: 0.3 },
  { content: cut, blend: 'SCREEN', opacity: 0.4 }
]
const stack = new LayerStack(SIDE, SIDE, layers)
measure('stack of 5 layers, whole', () => stack.picture(), 1)
measure('stack of 5 layers, tile', () => stack.tile(edge), 15)

for (const size of [30, 100, 300]) {
  const quick = new QuickSelection(photo, { size })
  const frame = (i: number) => {
    quick.add(1000 + i * 20, 2000 + 500 * Math.sin(i / 16))
    quick.flush()
  }
  measure(`quick selection ${size} px, one frame of 20 px`, frame, 100)
}
const lasso = new EdgeLasso(photo)
lasso.press(300, 2000)
measure(
  'edge lasso, one move of 12 px',
  (i) => {
    const turn = Math.PI + i * 0.007
    lasso.move(2000 + 1700 * Math.cos(turn), 2000 + 1700 * Math.sin(turn))
  },
  300
)
measure('edge lasso, closing', () => lasso.close())

measure('refine: smooth 3, whole', () => refineMask(round, { smooth: 3 }))
measure('refine: shift 3, whole', () => refineMask(round, { shift: 3 }))
const all = { smooth: 2, shift: -1, feather: 1, contrast: 0.2 }
measure('refine: all steps, whole', () => refineMask(round, all))
measure('refine: all steps, tile', () => refineTile(round, all, edge), 15)

for (const wide of [20, 80, 240]) {
  const lines = {
    inner: [oval(2000, 2000, 1700 - wide / 2, 1700 - wide / 2)],
    outer: [oval(2000, 2000, 1700 + wide / 2, 1700 + wide / 2)]
  }
  const cutout = new TwoLineCutout(photo, lines)
  measure(`two lines ${wide} px apart, whole`, () => new TwoLineCutout(photo, lines).whole(), 1)
  measure(`two lines ${wide} px apart, reading the lines`, () => new TwoLineCutout(photo, lines))
  measure(`two lines ${wide} px apart, tile`, () => cutout.tile(edge), 15)
}

measure('matte out, whole', () => removeMatte(cut, WHITE_MATTE))
measure('matte out, tile', () => removeMatte(cut, WHITE_MATTE, null, [edge]), 15)
measure('colour to see-through, whole', () => colorToAlpha(photo, WHITE_MATTE))
measure('fringe 2, whole', () => removeFringe(cut))
measure('fringe 2, tile', () => removeFringe(cut, {}, null, null, [edge]), 15)
measure('bleed 32, whole', () => bleedEdges(cut))
measure('bleed 32, tile', () => bleedEdges(cut, {}, null, [edge], [180, 90, 60]), 15)
measure('trim box and crop', () => cropPixels(cut, contentBox(cut) ?? cut.bounds()))
