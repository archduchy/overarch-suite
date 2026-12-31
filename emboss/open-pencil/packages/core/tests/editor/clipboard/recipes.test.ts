import { afterAll, describe, expect, test } from 'bun:test'

import {
  digestsOf,
  holdsBytes,
  layerNamed,
  maskedLayer,
  maskedPictures,
  picturesOf,
  seededPicture,
  store
} from '#core-tests/helpers/recipes'
import { closeEditors, imageFill, openEditor } from '#core-tests/pixels/helpers'

import { figmaClipboardPayload, parseFigmaClipboard } from '@open-pencil/fig/clipboard'
import {
  isClippedToBelow,
  recipeState,
  withClipToBelow,
  withoutOriginal
} from '@open-pencil/scene-graph/pictures'
import { layerMediaHashes } from '@open-pencil/scene-graph/transfer'
import { expectDefined } from '@open-pencil/test-support/assert'

import type { Editor } from '#core/editor'

afterAll(closeEditors)

const pageOf = ({ graph }: Editor) => graph.getPages()[0].id

function maskedDocument() {
  const editor = openEditor()
  const pictures = maskedPictures(1)
  const node = maskedLayer(editor.graph, pageOf(editor), pictures)
  return { editor, node, pictures }
}

async function copyOf(editor: Editor, id: string, properties = false) {
  editor.select([id])
  const payload = await editor.prepareCopy({ properties })
  return { html: payload.html, snapshot: expectDefined(payload.snapshot, 'snapshot') }
}

describe('a layer with a mask', () => {
  test('is pasted into another document with all its pictures', async () => {
    const { editor, node, pictures } = maskedDocument()
    const { snapshot } = await copyOf(editor, node.id)
    const other = openEditor()
    await other.pasteSnapshot(snapshot)
    const pasted = layerNamed(other.graph, 'Photo')
    expect(recipeState(pasted, other.graph.images)).toBe('fits')
    expect(picturesOf(other.graph, pasted)).toEqual(digestsOf(pictures))
  })

  test('goes to other programs as its finished picture, and nothing of the others', async () => {
    const { editor, node, pictures } = maskedDocument()
    const { html } = await copyOf(editor, node.id)
    expect(figmaClipboardPayload(html)).not.toBeNull()
    const { blobs, nodes } = expectDefined(await parseFigmaClipboard(html), 'clipboard')
    const holds = (part: Uint8Array) => blobs.some((blob) => holdsBytes(blob, part))
    expect(holds(pictures.shown)).toBe(true)
    for (const part of [pictures.original, pictures.source, pictures.mask])
      expect(holds(part)).toBe(false)
    for (const name of Object.values(digestsOf({ ...pictures, shown: pictures.source })))
      expect(JSON.stringify(nodes)).not.toContain(name)

    const other = openEditor()
    await other.pasteFromHTML(html)
    const pasted = layerNamed(other.graph, 'Photo')
    expect(recipeState(pasted, other.graph.images)).toBe('none')
    expect(layerMediaHashes(pasted)).toEqual([digestsOf(pictures).shown])
  })

  test('is copied without the original it was made to forget', async () => {
    const { editor, node, pictures } = maskedDocument()
    const forgot = (isFlat: boolean) => {
      const layer = layerNamed(editor.graph, 'Photo')
      editor.graph.updateNode(node.id, expectDefined(withoutOriginal(layer, isFlat), 'changes'))
    }
    const bytesIn = async () => {
      const { snapshot } = await copyOf(editor, node.id)
      const other = openEditor()
      await other.pasteSnapshot(snapshot)
      const pasted = layerNamed(other.graph, 'Photo')
      const { original } = digestsOf(pictures)
      expect(JSON.stringify(pasted.pluginData)).not.toContain(original)
      expect(other.graph.images.has(original)).toBe(false)
      return other.graph.images.size
    }
    forgot(false)
    expect(await bytesIn()).toBe(3)
    forgot(true)
    expect(await bytesIn()).toBe(1)
  })

  test('gives its look, picture and mask, to another layer', async () => {
    const { editor, node, pictures } = maskedDocument()
    const { snapshot } = await copyOf(editor, node.id, true)
    const other = openEditor()
    const target = other.graph.createNode('RECTANGLE', pageOf(other), { name: 'Target' })
    const before = structuredClone(target.pluginData)
    other.select([target.id])
    expect(await other.pastePropertiesFromSnapshot(snapshot)).toBe(1)
    const pasted = layerNamed(other.graph, 'Target')
    expect(recipeState(pasted, other.graph.images)).toBe('fits')
    expect(picturesOf(other.graph, pasted)).toEqual(digestsOf(pictures))
    other.undoAction()
    expect(layerNamed(other.graph, 'Target').pluginData).toEqual(before)
  })

  test('has no mask left once it takes the look of a layer without one', async () => {
    const { editor, node } = maskedDocument()
    const plain = editor.graph.createNode('RECTANGLE', pageOf(editor), {
      fills: [imageFill(store(editor.graph, seededPicture(40)))]
    })
    const { snapshot } = await copyOf(editor, plain.id, true)
    editor.select([node.id])
    await editor.pastePropertiesFromSnapshot(snapshot)
    const pasted = layerNamed(editor.graph, 'Photo')
    expect(recipeState(pasted, editor.graph.images)).toBe('none')
    expect(layerMediaHashes(pasted)).toEqual(layerMediaHashes(plain))
  })
})

describe('a layer clipped to the one below', () => {
  /** Two layers over a base, both clipped to it, and the names of the pasted ones that still are. */
  async function pastedClipped(...copied: string[]) {
    const editor = openEditor()
    const ids = new Map<string, string>()
    for (const name of ['Base', 'First', 'Second']) {
      const node = editor.graph.createNode('RECTANGLE', pageOf(editor), { name })
      const pluginData = withClipToBelow(node, name !== 'Base')
      editor.graph.updateNode(node.id, { pluginData })
      ids.set(name, node.id)
    }
    editor.select(copied.map((name) => expectDefined(ids.get(name), name)))
    const { snapshot } = await editor.prepareCopy()
    const other = openEditor()
    await other.pasteSnapshot(expectDefined(snapshot, 'snapshot'))
    return copied.filter((name) => isClippedToBelow(layerNamed(other.graph, name)))
  }

  test('stays clipped when it is copied with that one', async () => {
    expect(await pastedClipped('Base', 'First', 'Second')).toEqual(['First', 'Second'])
    expect(await pastedClipped('Base', 'Second')).toEqual(['Second'])
  })

  test('is pasted whole without it, so it is not cut by what it is pasted over', async () => {
    expect(await pastedClipped('First')).toEqual([])
    expect(await pastedClipped('First', 'Second')).toEqual([])
  })

  test('stays clipped to it when something is pasted over that one', async () => {
    const editor = openEditor()
    const page = pageOf(editor)
    const base = editor.graph.createNode('RECTANGLE', page, { name: 'Base' })
    const clipped = editor.graph.createNode('RECTANGLE', page, { name: 'Clipped' })
    editor.graph.updateNode(clipped.id, { pluginData: withClipToBelow(clipped, true) })
    const top = editor.graph.createNode('RECTANGLE', page, { name: 'Top' })
    const { snapshot } = await copyOf(editor, top.id)
    editor.select([base.id])
    await editor.pasteSnapshot(snapshot)
    const [pasted] = editor.state.selectedIds
    expect(editor.graph.getNode(page)?.childIds).toEqual([base.id, clipped.id, pasted, top.id])
  })
})
