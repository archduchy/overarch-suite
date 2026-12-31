import { afterAll, describe, expect, test } from 'bun:test'

import { recipeOf, recipeState } from '@open-pencil/scene-graph/pictures'
import { expectDefined } from '@open-pencil/test-support/assert'

import type { Editor } from '#core/editor'
import { copyPixels, maskOfPicture } from '#core/pixels'
import { decodePicture } from '#core/pixels/decode'
import { pictureStoreOf } from '#core/pixels/images'

import {
  closeEditors,
  drawStroke,
  openEditor,
  pictureDocument,
  RED,
  rgbaOf,
  savedAndReopened,
  shownHash
} from '../helpers'
import { startWorkers, stopWorkers } from '../workers'
import { leftOf, maskedDocument, pixelsNamed, recipeIn, shownPixels } from './helpers'

afterAll(closeEditors)
afterAll(stopWorkers)

const steps = (editor: Editor) => editor.undo.stacks.undo.map(({ label }) => label)

const pixel = (rgba: Uint8Array, x: number, y: number, width = 300) => [
  ...rgba.subarray((y * width + x) * 4, (y * width + x) * 4 + 4)
]

const namesKept = (editor: Editor) => [
  ...expectDefined(pictureStoreOf(editor.graph), 'painted pictures').states.keys()
]

const across = (y: number): [number, number][] => [
  [20, y],
  [280, y]
]

describe('a mask on a layer', () => {
  test('hides what was not selected, as one undo step', async () => {
    const { editor, node, hash, original } = pictureDocument()
    const session = await editor.pictures.open(node.id)
    session.setSelection(leftOf(session, 150), 'Select')
    const before = steps(editor).length
    await session.recipes.addMask('selection')
    expect(steps(editor).slice(before)).toEqual(['Add mask'])

    const recipe = recipeIn(editor, node.id)
    expect(recipe).toMatchObject({
      source: hash,
      original: hash,
      mask: { on: true, density: 1, feather: 0, linked: true }
    })
    const shown = await shownPixels(editor, node.id)
    expect(pixel(shown, 149, 5)).toEqual(pixel(rgbaOf(original), 149, 5))
    expect(pixel(shown, 150, 5)[3]).toBe(0)
    // What is hidden is not gone.
    expect(rgbaOf(session.grid)).toEqual(rgbaOf(original))

    editor.undoAction()
    expect(shownHash(editor, node.id)).toBe(hash)
    expect(recipeOf(expectDefined(editor.graph.getNode(node.id), 'layer'))).toBeNull()
    expect(session.closed).toBe(false)
    editor.redoAction()
    expect(recipeIn(editor, node.id)).toEqual(recipe)
    expect(await shownPixels(editor, node.id)).toEqual(shown)
  })

  test('starts with everything shown, or with nothing', async () => {
    for (const from of ['all', 'nothing'] as const) {
      const { editor, node, original } = pictureDocument()
      const session = await editor.pictures.open(node.id)
      await session.recipes.addMask(from)
      const shown = await shownPixels(editor, node.id)
      if (from === 'all') expect(shown).toEqual(rgbaOf(original))
      else expect(shown.every((value, i) => i % 4 !== 3 || value === 0)).toBe(true)
    }
  })

  test('is refused where there is one, and nothing changes', async () => {
    const { editor, node, session } = await maskedDocument()
    const [name, count] = [shownHash(editor, node.id), steps(editor).length]
    await expect(session.recipes.addMask('all')).rejects.toThrow('has a mask already')
    const lines = { inner: [], outer: [] }
    await expect(session.recipes.cutTwoLines(lines)).rejects.toThrow('has a mask already')
    await session.rest()
    expect([shownHash(editor, node.id), steps(editor).length]).toEqual([name, count])
  })

  test('painting changes the pixels under it, and shows them through it', async () => {
    const { editor, node, session, hash } = await maskedDocument()
    const before = recipeIn(editor, node.id)
    drawStroke(editor, across(100))
    const after = recipeIn(editor, node.id)
    expect(after.source).not.toBe(before.source)
    expect(after.original).toBe(hash)
    expect(after.mask).toEqual(before.mask)
    const shown = await shownPixels(editor, node.id)
    expect(pixel(shown, 100, 100)).toEqual([255, 0, 0, 255])
    expect(pixel(shown, 200, 100)[3]).toBe(0)
    // The stroke is there where the mask hides it.
    expect(session.colorAt(200, 100)).toEqual([255, 0, 0, 255])
  })

  test('is painted on with greys, and an eraser hides', async () => {
    const { editor, node } = await maskedDocument()
    const selection = leftOf({ width: 300, height: 280 }, 200)
    editor.pictures.session?.setSelection(selection, 'Select')
    const session = await editor.pictures.open(node.id, 'mask')
    expect(session.part).toBe('mask')
    expect(session.selection?.equals(selection)).toBe(true)
    const { source } = recipeIn(editor, node.id)
    drawStroke(editor, across(100), { ...RED, color: [255, 255, 255] })
    drawStroke(editor, across(40), { ...RED, erase: true })
    drawStroke(editor, across(200))
    expect(recipeIn(editor, node.id).source).toBe(source)
    const grey = rgbaOf(session.grid)
    // Red is as light as a dark grey.
    expect(pixel(grey, 100, 200)).toEqual([53, 53, 53, 255])
    expect(pixel(grey, 100, 40)).toEqual([0, 0, 0, 255])
    expect(pixel(grey, 180, 100)).toEqual([255, 255, 255, 255])
    expect(pixel(grey, 220, 100)).toEqual([0, 0, 0, 255])
    await shownPixels(editor, node.id)
  })

  test('takes edits of its picture as greys too', async () => {
    const { editor, node } = await maskedDocument()
    const session = await editor.pictures.open(node.id, 'mask')
    await session.apply('Clear', (grid) => ({
      before: new Map(grid.tiles),
      after: new Map([...grid.tiles.keys()].map((key) => [key, undefined]))
    }))
    expect([...rgbaOf(session.grid)].every((value, i) => value === (i % 4 === 3 ? 255 : 0))).toBe(
      true
    )
    await shownPixels(editor, node.id)
  })

  test('is set, turned round, worked in and taken off, each as one step', async () => {
    const { editor, node, session, original } = await maskedDocument()
    const start = steps(editor).length
    const { recipes } = session
    await recipes.setMask('Mask density', { density: 0.5 })
    expect(pixel(await shownPixels(editor, node.id), 200, 5)[3]).toBe(
      Math.floor((pixel(rgbaOf(original), 200, 5)[3] * 128) / 255)
    )
    await recipes.setMask('Mask feather', { density: 1, feather: 20 })
    const soft = pixel(await shownPixels(editor, node.id), 162, 5)[3]
    expect(soft).toBeGreaterThan(0)
    expect(soft).toBeLessThan(pixel(rgbaOf(original), 162, 5)[3])
    await recipes.setMask('Mask off', { on: false })
    expect(await shownPixels(editor, node.id)).toEqual(rgbaOf(original))
    await recipes.setMask('Mask on', { on: true, feather: 0 })
    await recipes.changeMask('Invert mask', (mask) => mask.invert())
    const shown = await shownPixels(editor, node.id)
    expect(pixel(shown, 100, 5)[3]).toBe(0)
    await recipes.applyMask()
    expect(recipeOf(expectDefined(editor.graph.getNode(node.id), 'layer'))).toBeNull()
    expect(await shownPixels(editor, node.id)).toEqual(shown)
    expect(rgbaOf(session.grid)).toEqual(shown)
    expect(steps(editor).slice(start)).toHaveLength(6)

    editor.undoAction()
    await session.rest()
    expect(rgbaOf(session.grid)).toEqual(rgbaOf(original))
    await recipes.removeMask()
    expect(await shownPixels(editor, node.id)).toEqual(rgbaOf(original))
    expect(recipes.mask).toBeNull()
  })

  test('leaves nothing behind when work is cancelled', async () => {
    const { editor, node, session } = await maskedDocument()
    const [name, count] = [shownHash(editor, node.id), steps(editor).length]
    const states = namesKept(editor)
    const stop = new AbortController()
    const setting = session.recipes.setMask('Feather', { feather: 80 }, { signal: stop.signal })
    stop.abort()
    await expect(setting).rejects.toThrow()
    const turning = new AbortController()
    const turned = session.recipes.changeMask(
      'Invert mask',
      (mask) => {
        turning.abort()
        return mask.invert()
      },
      { signal: turning.signal }
    )
    await expect(turned).rejects.toThrow()
    await session.rest()
    expect([shownHash(editor, node.id), steps(editor).length]).toEqual([name, count])
    expect(namesKept(editor)).toEqual(states)
  })

  test('is not changed by work that something else overtook', async () => {
    const { editor, node, session } = await maskedDocument()
    const invert = session.recipes.changeMask('Invert mask', async (mask) => {
      // Deselecting came after the mask.
      editor.undoAction()
      editor.undoAction()
      return mask.invert()
    })
    await expect(invert).rejects.toThrow('changed while')
    expect(recipeOf(expectDefined(editor.graph.getNode(node.id), 'layer'))).toBeNull()
  })

  test('comes from two lines, with the untouched pixels below it', async () => {
    const { editor, node, original } = pictureDocument()
    editor.pictures.useWorkers(startWorkers(2))
    const session = await editor.pictures.open(node.id)
    const box = (from: number, to: number) => [
      { x: from, y: from },
      { x: to, y: from },
      { x: to, y: to },
      { x: from, y: to }
    ]
    const lines = { inner: [box(80, 200)], outer: [box(60, 220)] }
    const seen: number[] = []
    await session.recipes.cutTwoLines(lines, { onProgress: (done) => seen.push(done) })
    expect(seen.length).toBeGreaterThan(0)
    const mask = expectDefined(session.recipes.mask, 'mask')
    expect([mask.at(140, 140), mask.at(20, 20)]).toEqual([255, 0])
    const shown = await shownPixels(editor, node.id)
    expect(pixel(shown, 140, 140)).toEqual(pixel(rgbaOf(original), 140, 140))
    expect(steps(editor).at(-1)).toBe('Cut out with lines')

    await session.recipes.cutTwoLines(lines, { replaceMask: true })
    editor.undoAction()
    editor.undoAction()
    await session.rest()
    expect(rgbaOf(session.grid)).toEqual(rgbaOf(original))
  })

  test('is in the file, with everything it is made from', async () => {
    const { editor, node } = await maskedDocument()
    drawStroke(editor, across(100))
    const shown = await shownPixels(editor, node.id)
    const { graph } = await savedAndReopened(editor)
    const layer = expectDefined(
      [...graph.getAllNodes()].find(({ name }) => name === 'Photo'),
      'layer'
    )
    expect(recipeState(layer, graph.images)).toBe('fits')
    const after = openEditor({ graph })
    const session = await after.pictures.open(layer.id, 'mask')
    const recipe = recipeIn(after, layer.id)
    expect(maskOfPicture(session.grid).equals(leftOf(session, 150))).toBe(true)
    const stored = expectDefined(graph.images.get(recipe.shown), 'finished picture')
    expect(rgbaOf(expectDefined(await decodePicture(stored, null), 'pixels'))).toEqual(shown)
    drawStroke(after, across(200), { ...RED, erase: true })
    await shownPixels(after, layer.id)
  })

  test('is in what is copied', async () => {
    const { editor, session } = await maskedDocument()
    drawStroke(editor, across(100))
    expect(copyPixels(session)).toMatchObject({ x: 10, y: 0, width: 140 })
    const id = await editor.pictures.copyToNewLayer()
    const copy = await pixelsNamed(editor, shownHash(editor, id))
    expect(copy.colorAt(200, 100)[3]).toBe(0)
    expect(copy.colorAt(100, 100)).toEqual([255, 0, 0, 255])
  })

  test('of a newer version is asked about, and flattened', async () => {
    const { editor, node, session } = await maskedDocument()
    const shown = await shownPixels(editor, node.id)
    await session.close()
    const layer = expectDefined(editor.graph.getNode(node.id), 'layer')
    editor.graph.updateNode(node.id, {
      pluginData: layer.pluginData.map((entry) => ({
        ...entry,
        value: entry.value.replace('"version":1', '"version":1,"glow":{}')
      }))
    })
    expect(editor.pictures.canOpen(node.id)).toMatchObject({ ok: false, flattens: true })
    await expect(editor.pictures.open(node.id)).rejects.toThrow('newer version')
    await editor.pictures.flatten(node.id)
    expect(editor.pictures.canOpen(node.id)).toEqual({ ok: true })
    const flat = await editor.pictures.open(node.id)
    expect(rgbaOf(flat.grid)).toEqual(shown)
    editor.undoAction()
    expect(editor.pictures.canOpen(node.id).ok).toBe(false)
  })
})
