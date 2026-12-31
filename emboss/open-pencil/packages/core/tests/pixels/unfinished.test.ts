import { afterAll, describe, expect, test } from 'bun:test'

import { TileGrid } from '@open-pencil/pixels'
import { prepareImages } from '@open-pencil/scene-graph/images'
import { createDeferred } from '@open-pencil/std/async'
import { expectDefined } from '@open-pencil/test-support/assert'

import { decodePicture } from '#core/pixels/decode'
import { pictureStoreOf } from '#core/pixels/images'

import { closeEditors, pictureDocument } from './helpers'

afterAll(closeEditors)

const SIZE = { width: 40, height: 30 }

/** A document whose picture's layer can show pictures that are still being worked out. */
async function unfinishedDocument() {
  const { editor, node } = pictureDocument()
  await editor.pictures.open(node.id)
  const store = expectDefined(pictureStoreOf(editor.graph), 'pictures')
  /** Has the layer show a new picture of one colour, there once the function given is called. */
  const showLater = (red: number) => {
    const pixels = createDeferred<TileGrid>()
    const { name } = store.addLater({ from: [], make: () => pixels.promise }, SIZE)
    const [fill] = node.fills
    editor.graph.updateNode(node.id, { fills: [{ ...fill, imageHash: name }] })
    const rgba = new Uint8ClampedArray(SIZE.width * SIZE.height * 4)
    for (let at = 0; at < rgba.length; at += 4) rgba.set([red, 0, 0, 255], at)
    const finish = () => pixels.resolve(TileGrid.fromRgba(rgba, SIZE.width, SIZE.height))
    return { name, finish }
  }
  return { editor, showLater }
}

describe('a picture that is still being worked out', () => {
  test('is waited for as long as was asked, and no longer', async () => {
    const { editor, showLater } = await unfinishedDocument()
    expect(await editor.pictures.finished(1000)).toBe(true)
    const { finish } = showLater(200)
    expect(await editor.pictures.finished(5)).toBe(false)
    const waiting = editor.pictures.finished(60_000)
    finish()
    expect(await waiting).toBe(true)
    expect(await editor.pictures.finished(0)).toBe(true)
  })

  test('is in a save that began while the layer still showed another one', async () => {
    const { editor, showLater } = await unfinishedDocument()
    const { images } = editor.graph
    const first = showLater(100)
    const ready = prepareImages(images)
    const second = showLater(200)
    first.finish()
    setTimeout(second.finish, 20)
    await ready
    const file = expectDefined(images.get(second.name), 'picture file')
    const pixels = expectDefined(await decodePicture(file, null), 'pixels')
    expect(pixels.colorAt(5, 5)).toEqual([200, 0, 0, 255])
  })
})
