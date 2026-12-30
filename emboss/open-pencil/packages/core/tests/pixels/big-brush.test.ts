import { afterAll, describe, expect, spyOn, test } from 'bun:test'

import { ellipseMask, SplitStroke, type TileGrid, type WorkerPool } from '@open-pencil/pixels'
import { expectDefined } from '@open-pencil/test-support/assert'

import { SkiaRenderer } from '#core/canvas'
import { renderFromEditorState } from '#core/canvas/renderer/pipeline'
import { BLACK } from '#core/constants'
import { createDefaultEditorState, type Editor } from '#core/editor'
import type { PictureSession, StrokeOptions } from '#core/pixels'
import { openPictureOf } from '#core/pixels/open-sessions'

import { expectRgbaPixels } from '../canvas/helpers'
import { ck, closeEditors, pictureDocument, rgbaOf, savedAndReopened, shownHash } from './helpers'
import { startWorkers, stopWorkers } from './workers'

afterAll(closeEditors)

const WIDTH = 1300
const HEIGHT = 1000
const VIEW = 500
const BIG: StrokeOptions = {
  size: 700,
  hardness: 0.3,
  flow: 0.6,
  spacing: 0.1,
  opacity: 0.8,
  color: [255, 0, 0]
}

const renderer = new SkiaRenderer(ck, expectDefined(ck.MakeSurface(VIEW, VIEW), 'surface'))
/** Each frame that shows a big stroke calls this on it, so it says which one is on screen. */
const shown = spyOn(SplitStroke.prototype, 'flush')
afterAll(() => {
  shown.mockRestore()
  stopWorkers()
  renderer.destroy()
})

async function opened(pool: WorkerPool | null) {
  const painted = pictureDocument(WIDTH, HEIGHT)
  painted.editor.setCanvasKit(ck, renderer)
  painted.editor.pictures.useWorkers(pool)
  return { ...painted, session: await painted.editor.pictures.open(painted.node.id) }
}

/** Draws a bent stroke whose end is not made up of whole steps of the pen. */
function draw(session: PictureSession, options = BIG, x = 100) {
  const stroke = session.beginStroke(options)
  for (let i = 0; i < 12; i++) {
    stroke.add([{ x: x + i * 80, y: 300 + Math.sin(i) * 200, pressure: 0.4 + (i % 5) / 10 }])
  }
  return stroke
}

/** The pixels after the strokes, drawn on the page alone. */
async function drawnSlowly(...strokes: { options?: StrokeOptions; x?: number }[]) {
  const { session } = await opened(null)
  for (const { options, x } of strokes) draw(session, options, x).end()
  return rgbaOf(session.grid)
}

/** Resolves once nothing is being drawn or worked out any more. */
async function atRest(editor: Editor): Promise<void> {
  for (let i = 0; i < 1000 && editor.pictures.drawing; i++) await Bun.sleep(5)
  expect(editor.pictures.drawing).toBe(false)
}

function frame({ graph, state: { canvasVersion } }: Editor, zoom: number): Uint8Array {
  const state = createDefaultEditorState(graph.getPages()[0].id)
  Object.assign(state, { pageColor: BLACK, zoom, panX: 0, panY: 0, canvasVersion })
  renderFromEditorState(renderer, state, graph, null, VIEW, VIEW, false)
  renderer.surface.flush()
  const image = renderer.surface.makeImageSnapshot()
  const pixels = image.readPixels(0, 0, {
    width: VIEW,
    height: VIEW,
    colorType: ck.ColorType.RGBA_8888,
    alphaType: ck.AlphaType.Unpremul,
    colorSpace: ck.ColorSpace.SRGB
  })
  image.delete()
  return expectRgbaPixels(pixels).slice()
}

/**
 * The canvas once the stroke's preview has caught up, which takes several frames. The stroke says
 * when: frames may look alike before, as what each adds can lie outside the view.
 */
async function settledFrame(editor: Editor, zoom: number): Promise<Uint8Array> {
  for (let i = 0; i < 200; i++) {
    shown.mockClear()
    const pixels = frame(editor, zoom)
    const stroke: unknown = shown.mock.contexts.at(-1)
    if (!(stroke instanceof SplitStroke)) throw new Error('No big stroke is on screen')
    if (!stroke.unfinished) return pixels
    await Bun.sleep(2)
  }
  throw new Error('The preview never came to rest')
}

function apart(a: Uint8Array, b: Uint8Array): number {
  let sum = 0
  for (let i = 0; i < a.length; i++) sum += Math.abs(a[i] - b[i])
  return sum / a.length
}

const same = (grid: TileGrid, pixels: Uint8Array) =>
  Buffer.from(rgbaOf(grid)).equals(Buffer.from(pixels))

describe('a big brush, drawn by workers', () => {
  test('gives the bytes the page alone gives, through a selection, erasing, and undo', async () => {
    const kinds: StrokeOptions[] = [BIG, { ...BIG, erase: true }, { ...BIG, blend: 'MULTIPLY' }]
    const slow = await opened(null)
    const fast = await opened(startWorkers())
    const mask = ellipseMask(WIDTH, HEIGHT, { x0: 50, y0: 40, x1: 900, y1: 800 })
    for (const { session } of [slow, fast]) session.setSelection(mask, 'Select')
    const states = [rgbaOf(fast.session.grid)]
    for (const kind of kinds) {
      draw(slow.session, kind).end()
      draw(fast.session, kind).end()
      await atRest(fast.editor)
      states.push(rgbaOf(slow.session.grid))
      expect(same(fast.session.grid, states[states.length - 1])).toBe(true)
      expect(states[states.length - 1]).not.toEqual(states[states.length - 2])
    }
    for (const state of states.slice(0, -1).reverse()) {
      fast.editor.undoAction()
      expect(same(fast.session.grid, state)).toBe(true)
    }
    for (const state of states.slice(1)) {
      fast.editor.redoAction()
      expect(same(fast.session.grid, state)).toBe(true)
    }
    const { graph } = await savedAndReopened(fast.editor)
    expect(graph.images.size).toBe(2)
  })

  test('is shown while it is drawn, at each zoom, as it looks when it is done', async () => {
    const { editor, session } = await opened(startWorkers())
    const zooms = [0.25, 1]
    const before = zooms.map((zoom) => frame(editor, zoom))
    const grid = rgbaOf(session.grid)
    const stroke = draw(session)
    const during: Uint8Array[] = []
    for (const zoom of zooms) during.push(await settledFrame(editor, zoom))
    during.forEach((pixels, i) => expect(apart(pixels, before[i])).toBeGreaterThan(5))
    expect(same(session.grid, grid)).toBe(true)
    stroke.cancel()
    zooms.forEach((zoom, i) => expect(apart(frame(editor, zoom), before[i])).toBe(0))

    draw(session).end()
    await atRest(editor)
    zooms.forEach((zoom, i) => expect(apart(frame(editor, zoom), during[i])).toBeLessThan(1))
  })

  test('is undone right after it ended, and keeps its place among quick strokes', async () => {
    const { editor, session, node, hash } = await opened(startWorkers())
    const original = rgbaOf(session.grid)
    const one = await drawnSlowly({})
    const two = await drawnSlowly({}, { x: 300 })
    draw(session).end()
    expect(editor.pictures.drawing).toBe(true)
    editor.undoAction()
    expect(shownHash(editor, node.id)).toBe(hash)
    expect(same(session.grid, original)).toBe(true)
    editor.redoAction()
    expect(same(session.grid, one)).toBe(true)
    draw(session, BIG, 300).end()
    draw(session, { ...BIG, size: 30 }, 200).end()
    await atRest(editor)
    editor.undoAction()
    expect(same(session.grid, two)).toBe(true)
    editor.undoAction()
    expect(same(session.grid, one)).toBe(true)
  })

  test('is kept when the workers stop, or the picture is closed, before it is done', async () => {
    const expected = await drawnSlowly({})
    const pool = startWorkers()
    const broken = await opened(pool)
    const stroke = draw(broken.session)
    pool.close(new Error('A worker stopped'))
    stroke.end()
    await atRest(broken.editor)
    expect(same(broken.session.grid, expected)).toBe(true)
    // The next one has no workers at all.
    broken.editor.undoAction()
    draw(broken.session).end()
    await atRest(broken.editor)
    expect(same(broken.session.grid, expected)).toBe(true)

    const closed = await opened(startWorkers())
    draw(closed.session).end()
    await closed.session.close()
    const again = await closed.editor.pictures.open(closed.node.id)
    expect(same(again.grid, expected)).toBe(true)
    draw(again).end()
    await closed.editor.pictures.dispose()
    expect(again.closed).toBe(true)
    closed.editor.undoAction()
    expect(same((await closed.editor.pictures.open(closed.node.id)).grid, expected)).toBe(true)
  })

  test('is told to code that has only the document', async () => {
    const { editor, session, node } = await opened(startWorkers())
    const open = expectDefined(openPictureOf(editor.graph), 'open picture')
    expect(open).toMatchObject({ nodeId: node.id, drawing: false })
    expect(open.session).toBe(session)
    const stroke = draw(session)
    expect(open.drawing).toBe(true)
    stroke.end()
    expect(open.drawing).toBe(true)
    await atRest(editor)
    expect(open.drawing).toBe(false)
    const { node: next, editor: another } = pictureDocument()
    expect(openPictureOf(another.graph)).toBeNull()
    await another.pictures.open(next.id)
    await session.close()
    expect(openPictureOf(editor.graph)).toBeNull()
    expect(openPictureOf(another.graph)?.nodeId).toBe(next.id)
  })

  test('goes with its layer', async () => {
    const { editor, session, node, hash } = await opened(startWorkers())
    draw(session).end()
    draw(session, BIG, 300).end()
    editor.graph.deleteNode(node.id)
    expect(session.closed).toBe(true)
    expect(editor.pictures.drawing).toBe(false)
    await Bun.sleep(200)
    expect(editor.graph.getNode(node.id)).toBeUndefined()
    expect(editor.graph.images.has(hash)).toBe(true)
  })
})
