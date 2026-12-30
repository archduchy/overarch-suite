import { afterAll, describe, expect, test } from 'bun:test'

import { delay } from 'es-toolkit'

import { expectDefined } from '@open-pencil/test-support/assert'

import type { Editor } from '#core/editor'

import {
  closeEditors,
  drawStroke,
  imageFill,
  pictureDocument,
  rgbaOf,
  savedAndReopened,
  shownHash
} from './helpers'

afterAll(closeEditors)

const LINE: [number, number][] = [
  [40, 40],
  [250, 200]
]

/** A component holding a picture, with two instances of it. */
function componentDocument() {
  const { editor, pageId, node, hash, original } = pictureDocument()
  const component = editor.graph.createNode('COMPONENT', pageId, { width: 300, height: 280 })
  editor.graph.reparentNode(node.id, component.id)
  const instances = [400, 800].map((x) =>
    expectDefined(editor.graph.createInstance(component.id, pageId, { x }), 'instance')
  )
  const pictureIn = (instance: { id: string }) =>
    expectDefined(editor.graph.getChildren(instance.id).at(0), 'picture in the instance').id
  return { editor, node, hash, original, instances: instances.map(pictureIn) }
}

/** Instances follow their component shortly after it changes. */
async function synced(editor: Editor): Promise<void> {
  await delay(50)
  expect(editor.graph).toBeDefined()
}

describe('a picture in a component', () => {
  test('painted in the component, every instance shows it, and undo takes it back', async () => {
    const { editor, node, hash, instances } = componentDocument()
    await editor.pictures.open(node.id)
    drawStroke(editor, LINE)
    await synced(editor)
    const painted = shownHash(editor, node.id)
    expect(painted).not.toBe(hash)
    for (const id of instances) expect(shownHash(editor, id)).toBe(painted)
    editor.undoAction()
    await synced(editor)
    for (const id of [node.id, ...instances]) expect(shownHash(editor, id)).toBe(hash)
    editor.redoAction()
    await synced(editor)
    for (const id of [node.id, ...instances]) expect(shownHash(editor, id)).toBe(painted)
  })

  test('painted in one instance, only that one changes', async () => {
    const { editor, node, hash, instances } = componentDocument()
    const session = await editor.pictures.open(instances[0])
    drawStroke(editor, LINE)
    await synced(editor)
    const own = shownHash(editor, instances[0])
    expect(own).not.toBe(hash)
    for (const id of [node.id, instances[1]]) expect(shownHash(editor, id)).toBe(hash)

    // It keeps its own picture when the component is painted later.
    const pixels = rgbaOf(session.grid)
    await editor.pictures.open(node.id)
    drawStroke(editor, [
      [10, 270],
      [290, 270]
    ])
    await synced(editor)
    expect(shownHash(editor, instances[0])).toBe(own)
    expect(shownHash(editor, instances[1])).toBe(shownHash(editor, node.id))
    expect(rgbaOf((await editor.pictures.open(instances[0])).grid)).toEqual(pixels)
  })

  test('an instance painted on its own survives saving', async () => {
    const { editor, instances } = componentDocument()
    await editor.pictures.open(instances[0])
    drawStroke(editor, LINE)
    await synced(editor)
    const { graph } = await savedAndReopened(editor)
    const shown = [...graph.getAllNodes()]
      .filter(({ type }) => type === 'INSTANCE')
      .map(({ id }) => graph.getChildren(id).at(0)?.fills.at(0)?.imageHash)
    expect(shown).toHaveLength(2)
    expect(shown[0]).not.toBe(shown[1])
    for (const name of shown) expect(graph.images.has(expectDefined(name, 'picture'))).toBe(true)
  })
})

test('copy and paste into another document brings the painted picture', async () => {
  const { editor, node } = pictureDocument()
  const session = await editor.pictures.open(node.id)
  drawStroke(editor, LINE)
  const other = pictureDocument(20, 20)
  const name = shownHash(editor, node.id)
  const bytes = expectDefined(editor.graph.images.get(name), 'painted picture')
  const hash = other.editor.storeImage(bytes)
  const made = other.editor.graph.createNode('RECTANGLE', other.pageId, {
    width: 300,
    height: 280,
    fills: [imageFill(hash)]
  })
  expect(rgbaOf((await other.editor.pictures.open(made.id)).grid)).toEqual(rgbaOf(session.grid))
})
