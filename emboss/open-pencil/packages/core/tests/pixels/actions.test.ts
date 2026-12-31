import { afterAll, describe, expect, test } from 'bun:test'

import { ellipseMask, encodePNG, liftPixels, rectangleMask, TileGrid } from '@open-pencil/pixels'
import { limitFollowedDrawing } from '@open-pencil/scene-graph'
import { computeImageHash } from '@open-pencil/scene-graph/images'
import { clippedChildren } from '@open-pencil/scene-graph/masks'
import { withClipToBelow } from '@open-pencil/scene-graph/pictures'
import { expectDefined } from '@open-pencil/test-support/assert'

import { copyPixels, cutPixels, pastePixels } from '#core/pixels'

import {
  ck,
  closeEditors,
  drawStroke,
  imageFill,
  openEditor,
  pictureDocument,
  RED,
  rgbaOf,
  savedAndReopened,
  shownHash
} from './helpers'

afterAll(closeEditors)

const LINE: [number, number][] = [
  [40, 40],
  [250, 200]
]

describe('new pictures', () => {
  test('an empty picture is see-through, takes paint, and goes with undo', async () => {
    const { editor, pageId } = pictureDocument()
    const before = editor.graph.getNode(pageId)?.childIds.length
    const id = await editor.pictures.addEmpty({
      width: 400,
      height: 300,
      center: { x: 500, y: 500 }
    })
    const node = expectDefined(editor.graph.getNode(id), 'new layer')
    expect([node.x, node.y, node.width, node.height]).toEqual([300, 350, 400, 300])
    expect([...editor.state.selectedIds]).toEqual([id])
    const session = await editor.pictures.open(id)
    expect(rgbaOf(session.grid).every((value) => value === 0)).toBe(true)
    drawStroke(editor, LINE)
    expect(session.colorAt(40, 40)).toEqual([255, 0, 0, 255])
    const { graph } = await savedAndReopened(editor)
    expect(graph.images.size).toBe(2)
    editor.undoAction()
    editor.undoAction()
    expect(editor.graph.getNode(id)).toBeUndefined()
    expect(editor.graph.getNode(pageId)?.childIds).toHaveLength(before ?? 0)
    expect(session.closed).toBe(true)
  })

  test('layers turned into a picture stay, hidden, and look the same', async () => {
    const editor = openEditor()
    const pageId = editor.graph.getPages()[0].id
    const solid = (r: number, g: number, b: number) => ({
      type: 'SOLID' as const,
      color: { r, g, b, a: 1 },
      opacity: 1,
      visible: true
    })
    const red = editor.graph.createNode('RECTANGLE', pageId, {
      x: 100,
      y: 50,
      width: 60,
      height: 40,
      fills: [solid(1, 0, 0)]
    })
    const blue = editor.graph.createNode('RECTANGLE', pageId, {
      x: 140,
      y: 70,
      width: 60,
      height: 40,
      fills: [solid(0, 0, 1)]
    })
    const id = await editor.pictures.turnInto([red.id, blue.id], { scale: 2 })
    const made = expectDefined(editor.graph.getNode(id), 'picture')
    expect([made.x, made.y, made.width, made.height]).toEqual([100, 50, 100, 60])
    expect([red, blue].map((node) => editor.graph.getNode(node.id)?.visible)).toEqual([
      false,
      false
    ])
    const session = await editor.pictures.open(id)
    expect([session.width, session.height]).toEqual([200, 120])
    expect(session.colorAt(10, 10)).toEqual([255, 0, 0, 255])
    expect(session.colorAt(100, 60)).toEqual([0, 0, 255, 255])
    expect(session.colorAt(190, 10)[3]).toBe(0)
    editor.undoAction()
    expect(editor.graph.getNode(id)).toBeUndefined()
    expect(editor.graph.getNode(red.id)?.visible).toBe(true)
  })
})

describe('pixels cut, copied and pasted', () => {
  test('a cut selection pasted back gives the same picture', async () => {
    const { editor, node, original } = pictureDocument()
    const session = await editor.pictures.open(node.id)
    const spots = [
      [100, 100],
      [112, 90],
      [80, 101],
      [20, 20]
    ]
    const colors = spots.map(([x, y]) => session.colorAt(x, y))
    const circle = ellipseMask(300, 280, { x0: 60, y0: 50, x1: 160, y1: 150 })
    session.setSelection(circle, 'Select')
    const copied = expectDefined(copyPixels(session), 'copied pixels')
    const cut = expectDefined(await cutPixels(session), 'cut pixels')
    expect(cut).toEqual(copied)
    expect(session.colorAt(110, 100)[3]).toBe(0)
    expect(session.colorAt(20, 20)).toEqual(colors[3])
    session.setSelection(null, 'Deselect')
    await pastePixels(session, cut, ck)
    // Inside the circle, away from its soft edge, all is back.
    spots.forEach(([x, y], i) => {
      expect(session.colorAt(x, y)[3]).toBe(colors[i][3])
      if (colors[i][3] === 255) expect(session.colorAt(x, y)).toEqual(colors[i])
    })
    for (let i = 0; i < 4; i++) editor.undoAction()
    expect(rgbaOf(session.grid)).toEqual(rgbaOf(original))
  })
})

describe('painted layers elsewhere', () => {
  test('pasted into another document they bring their pixels, named by their bytes', async () => {
    const { editor, node } = pictureDocument()
    const session = await editor.pictures.open(node.id)
    drawStroke(editor, LINE)
    editor.select([node.id])
    const { snapshot, html } = await editor.prepareCopy()
    const inSnapshot = openEditor()
    inSnapshot.pasteSnapshot(expectDefined(snapshot, 'snapshot'))
    const fromHTML = openEditor()
    await fromHTML.pasteFromHTML(html)
    // Text on the clipboard brings no pictures, as in Figma; the name is still the picture's.
    const [written] = fromHTML.graph.getChildren(fromHTML.state.currentPageId)
    const [pasted] = inSnapshot.graph.getChildren(inSnapshot.state.currentPageId)
    const name = shownHash(inSnapshot, pasted.id)
    const bytes = expectDefined(inSnapshot.graph.images.get(name), 'picture')
    expect(name).toBe(computeImageHash(bytes))
    expect(shownHash(fromHTML, written.id)).toBe(name)
    const { graph } = await savedAndReopened(inSnapshot)
    const [saved] = graph.getChildren(graph.getPages()[0].id)
    const reopened = openEditor({ graph })
    expect(rgbaOf((await reopened.pictures.open(saved.id)).grid)).toEqual(rgbaOf(session.grid))
  })

  test('sharing the document ends painting and keeps the stroke in progress', async () => {
    const { editor, node, hash } = pictureDocument()
    const session = await editor.pictures.open(node.id)
    session.beginStroke(RED).add([{ x: 60, y: 60, pressure: 1 }])
    const stop = limitFollowedDrawing(editor.graph, {
      mayDraw: () => true,
      mayKeep: () => true
    })
    expect(session.closed).toBe(true)
    expect(shownHash(editor, node.id)).not.toBe(hash)
    expect(editor.pictures.canOpen(node.id)).toEqual({
      ok: false,
      reason: 'Pictures cannot be edited while the document is shared.'
    })
    await expect(editor.pictures.open(node.id)).rejects.toThrow('shared')
    stop()
    expect(rgbaOf((await editor.pictures.open(node.id)).grid)).toEqual(rgbaOf(session.grid))
  })
})

describe('copying into a new layer', () => {
  test('takes the selected pixels to the same place, softly, as one undo step', async () => {
    const place = { x: 30, y: 40, width: 500, height: 200, rotation: 30, flipX: true }
    const crop = { m00: 0.5, m01: 0, m02: 0.2, m10: 0, m11: 0.6, m12: 0.1 }
    const filters = { exposure: 0.3 }
    const { editor, pageId, node, original } = pictureDocument(300, 280, place, {
      imageScaleMode: 'CROP',
      imageTransform: crop,
      filters,
      opacity: 0.5
    })
    editor.graph.createNode('RECTANGLE', pageId, { name: 'On top' })
    const session = await editor.pictures.open(node.id)
    const mask = ellipseMask(300, 280, { x0: 20, y0: 20, x1: 200, y1: 240 })
    session.setSelection(mask, 'Select')
    const source = shownHash(editor, node.id)
    const id = await editor.pictures.copyToNewLayer()
    const made = expectDefined(editor.graph.getNode(id), 'new layer')
    const order = editor.graph.getChildren(pageId).map(({ name }) => name)
    expect(order).toEqual(['Photo', 'Photo copy', 'On top'])
    expect(made).toMatchObject(place)
    expect(made.fills).toEqual([{ ...node.fills[0], imageHash: shownHash(editor, id) }])
    expect([...editor.state.selectedIds]).toEqual([id])
    expect(session.closed).toBe(false)
    expect(shownHash(editor, node.id)).toBe(source)
    expect(rgbaOf(session.grid)).toEqual(rgbaOf(original))

    const copied = liftPixels(original, mask).pixels
    const { graph } = await savedAndReopened(editor)
    const saved = expectDefined(
      graph.getChildren(graph.getPages()[0].id).find(({ name }) => name === 'Photo copy'),
      'saved layer'
    )
    const reopened = openEditor({ graph })
    expect(rgbaOf((await reopened.pictures.open(saved.id)).grid)).toEqual(rgbaOf(copied))

    editor.undoAction()
    expect(editor.graph.getNode(id)).toBeUndefined()
    expect(session.selection).not.toBeNull()
    editor.redoAction()
    expect(rgbaOf((await editor.pictures.open(id)).grid)).toEqual(rgbaOf(copied))
  })

  test('keeps layers clipped to the picture so, and a clipped one clipped to what it was', async () => {
    const { editor, pageId, node } = pictureDocument()
    const clipped = editor.graph.createNode('RECTANGLE', pageId, { name: 'Clipped' })
    const clip = (id: string) => {
      const layer = expectDefined(editor.graph.getNode(id), 'layer')
      editor.graph.updateNode(id, { pluginData: withClipToBelow(layer, true) })
    }
    clip(clipped.id)
    const over = () => clippedChildren(editor.graph, editor.graph.getNode(pageId)?.childIds ?? [])
    await editor.pictures.open(node.id)
    await editor.pictures.copyToNewLayer()
    expect(over()?.over).toEqual(new Map([[node.id, [clipped.id]]]))
    editor.undoAction()
    await editor.pictures.turnInto([node.id])
    expect(over()?.over).toEqual(new Map([[node.id, [clipped.id]]]))
    editor.undoAction()

    const base = editor.graph.createNode('RECTANGLE', pageId, { name: 'Base' })
    editor.graph.insertChildAt(base.id, pageId, 0)
    clip(node.id)
    const copy = await editor.pictures.copyToNewLayer()
    expect(over()?.over).toEqual(new Map([[base.id, [node.id, copy, clipped.id]]]))
  })

  test('ends a stroke first, and copies all without a selection', async () => {
    const { editor, node, hash } = pictureDocument()
    const session = await editor.pictures.open(node.id)
    session.beginStroke(RED).add([{ x: 60, y: 60, pressure: 1 }])
    const id = await editor.pictures.copyToNewLayer()
    const painted = rgbaOf(session.grid)
    expect(session.colorAt(60, 60)).toEqual([255, 0, 0, 255])
    editor.undoAction()
    expect(editor.graph.getNode(id)).toBeUndefined()
    expect(rgbaOf(session.grid)).toEqual(painted)
    editor.undoAction()
    expect(shownHash(editor, node.id)).toBe(hash)
    editor.redoAction()
    editor.redoAction()
    expect(rgbaOf((await editor.pictures.open(id)).grid)).toEqual(painted)
  })

  test('says so when there is nothing to copy or no place for it', async () => {
    const { editor, pageId, node } = pictureDocument()
    await expect(editor.pictures.copyToNewLayer()).rejects.toThrow('No picture is open')
    const session = await editor.pictures.open(node.id)
    session.setSelection(rectangleMask(300, 280, { x0: 0, y0: 0, x1: 16, y1: 16 }), 'Select')
    await expect(editor.pictures.copyToNewLayer()).rejects.toThrow('see-through')
    const component = editor.graph.createNode('COMPONENT', pageId, { width: 300, height: 280 })
    editor.graph.reparentNode(node.id, component.id)
    const instance = expectDefined(editor.graph.createInstance(component.id, pageId), 'instance')
    await editor.pictures.open(instance.childIds[0])
    await expect(editor.pictures.copyToNewLayer()).rejects.toThrow('copy of a component')
  })

  test('takes no place in a row of layers', async () => {
    const { editor, pageId, node } = pictureDocument()
    const row = editor.graph.createNode('FRAME', pageId, {
      layoutMode: 'HORIZONTAL',
      itemSpacing: 10
    })
    editor.graph.reparentNode(node.id, row.id)
    const next = editor.graph.createNode('RECTANGLE', row.id, { width: 50, height: 50 })
    editor.runLayoutForNode(row.id)
    const before = [node, next].map(({ id }) => editor.graph.getNode(id)?.x)
    await editor.pictures.open(node.id)
    const id = await editor.pictures.copyToNewLayer()
    expect([node, next].map((layer) => editor.graph.getNode(layer.id)?.x)).toEqual(before)
    expect(editor.graph.getNode(id)?.x).toBe(before[0])
  })
})

test('a picture with filters is painted before they apply, and keeps them', async () => {
  const filters = { exposure: 0.5, contrast: -0.2 }
  const { editor, node, original } = pictureDocument(300, 280, {}, { filters })
  const session = await editor.pictures.open(node.id)
  expect(rgbaOf(session.grid)).toEqual(rgbaOf(original))
  drawStroke(editor, LINE)
  expect(session.colorAt(40, 40)).toEqual([255, 0, 0, 255])
  expect(editor.graph.getNode(node.id)?.fills[0].filters).toEqual(filters)
})

test('pictures too large to paint on are refused before they are read', async () => {
  const { editor, pageId } = pictureDocument()
  const png = (width: number, height: number) => {
    const bytes = new Uint8Array(encodePNG(new TileGrid(1, 1)))
    const view = new DataView(bytes.buffer)
    view.setUint32(16, width)
    view.setUint32(20, height)
    return bytes
  }
  for (const [width, height, reason] of [
    [16385, 10, '16384 pixels'],
    [12000, 9000, '100 million']
  ] as const) {
    const fills = [imageFill(editor.storeImage(png(width, height)))]
    const { id } = editor.graph.createNode('RECTANGLE', pageId, { width: 50, height: 50, fills })
    const answer = editor.pictures.canOpen(id)
    expect(answer.ok ? '' : answer.reason).toContain(reason)
    // oxlint-disable-next-line no-await-in-loop -- one picture is open at a time
    await expect(editor.pictures.open(id)).rejects.toThrow(reason)
  }
})
