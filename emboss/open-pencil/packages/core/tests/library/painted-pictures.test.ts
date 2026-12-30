import { afterAll, describe, expect, test } from 'bun:test'

import { decodePNG, type TileGrid } from '@open-pencil/pixels'
import type { SceneGraph, SceneNode } from '@open-pencil/scene-graph'
import {
  computeImageHash,
  isLazyImageName,
  UnreadableImageError
} from '@open-pencil/scene-graph/images'
import { layerMediaHashes } from '@open-pencil/scene-graph/transfer'
import { expectDefined } from '@open-pencil/test-support/assert'

import {
  createLibraryRevision,
  discoverPublishableLibraryChanges,
  encodeStoredLibraryRevision,
  materializeLibraryAsset,
  publishLibraryInDocument,
  readPublishedLibraryRevision,
  type ComponentLibraryRevision
} from '#core/library'
import { pictureStoreOf } from '#core/pixels/images'

import {
  closeEditors,
  drawStroke,
  imageFill,
  openEditor,
  pictureDocument,
  rgbaOf,
  savedAndReopened,
  shownHash
} from '../pixels/helpers'

afterAll(closeEditors)

const PASSING_NAME = /px-[\da-f]{32}/

const DS = { libraryId: 'design-system', name: 'Design system' }

const publish = (graph: SceneGraph) => createLibraryRevision({ ...DS, graph })

/** A component that shows a picture with a stroke painted on it, and more of it if asked. */
async function paintedComponent(more: (picture: SceneNode) => Partial<SceneNode> = () => ({})) {
  const made = pictureDocument()
  const { editor, pageId, node } = made
  const component = editor.graph.createNode('COMPONENT', pageId, {
    name: 'Photo card',
    componentKey: 'photo',
    width: 300,
    height: 280
  })
  editor.graph.reparentNode(node.id, component.id)
  const session = await editor.pictures.open(node.id)
  drawStroke(editor, [
    [40, 40],
    [250, 200]
  ])
  const pixels = session.grid.clone()
  await session.close()
  editor.graph.updateNode(node.id, more(expectDefined(editor.graph.getNode(node.id), 'picture')))
  return { ...made, component, pixels }
}

/** Every text of a revision as a catalog stores it. */
const storedText = (revision: ComponentLibraryRevision) =>
  JSON.stringify(encodeStoredLibraryRevision(revision))

/** The same text with layer ids counted from its start, as ids go on counting between revisions. */
function countedAnew(text: string): string {
  const ids = new Map<string, string>()
  return text.replace(/\d+:\d+/g, (id) => {
    const counted = ids.get(id) ?? `#${ids.size}`
    ids.set(id, counted)
    return counted
  })
}

function expectNamedByBytes({ graph }: ComponentLibraryRevision) {
  for (const [name, bytes] of graph.images) expect(name).toBe(computeImageHash(bytes))
  for (const node of graph.getAllNodes()) {
    for (const hash of layerMediaHashes(node)) expect(graph.images.has(hash)).toBe(true)
  }
}

/** The pixels the first layer of the component shows in another document, saved and reopened. */
async function insertedPixels(revision: ComponentLibraryRevision): Promise<TileGrid> {
  const user = openEditor()
  const { componentId } = materializeLibraryAsset(user.graph, revision, 'photo')
  const pageId = user.graph.getPages()[0].id
  user.graph.createInstance(expectDefined(componentId, 'component'), pageId, { name: 'Card' })
  const { graph } = await savedAndReopened(user)
  const card = graph.getChildren(graph.getPages()[0].id).find(({ name }) => name === 'Card')
  const shown = graph.getNode(expectDefined(card, 'instance').childIds[0])?.fills[0]?.imageHash
  return decodePNG(expectDefined(graph.images.get(expectDefined(shown, 'picture')), 'bytes'))
}

describe('a library with a painted picture', () => {
  test('published before the document is saved has the pixels under a lasting name', async () => {
    const { editor, node, pixels } = await paintedComponent()
    const before = shownHash(editor, node.id)
    expect(isLazyImageName(before)).toBe(true)

    const revision = await publish(editor.graph)

    expect(storedText(revision)).not.toMatch(PASSING_NAME)
    expectNamedByBytes(revision)
    expect(rgbaOf(await insertedPixels(revision))).toEqual(rgbaOf(pixels))
    // The document itself still shows the picture that undo and redo know.
    expect(shownHash(editor, node.id)).toBe(before)
  })

  test('published after saving, and from the saved file, is the same and lists no change', async () => {
    const { editor, pixels } = await paintedComponent()
    const unsaved = await publish(editor.graph)
    const { graph } = await savedAndReopened(editor)

    for (const source of [editor.graph, graph]) {
      const { current, changes } = await discoverPublishableLibraryChanges(unsaved, source)
      expect(changes).toEqual([])
      expect(current.manifest.assets.map((asset) => asset.contentHash)).toEqual(
        unsaved.manifest.assets.map((asset) => asset.contentHash)
      )
      expect(storedText(current)).not.toMatch(PASSING_NAME)
      expectNamedByBytes(current)
      expect(rgbaOf(await insertedPixels(current))).toEqual(rgbaOf(pixels))
    }
  })

  test('published into its own document keeps its picture there while painting goes on', async () => {
    const { editor, node, pixels } = await paintedComponent()
    const published = await publishLibraryInDocument(editor.graph, DS)
    await editor.pictures.open(node.id)
    drawStroke(editor, [
      [20, 250],
      [280, 250]
    ])
    const { graph } = await savedAndReopened(editor)

    const kept = expectDefined(await readPublishedLibraryRevision(graph), 'published version')
    expect(kept.manifest.revisionId).toBe(published.manifest.revisionId)
    expect(storedText(kept)).not.toMatch(PASSING_NAME)
    expect(rgbaOf(await insertedPixels(kept))).toEqual(rgbaOf(pixels))
    const { changes } = await discoverPublishableLibraryChanges(kept, graph)
    expect(changes.map(({ kind }) => kind)).toEqual(['modified'])
  })

  test('names it anew wherever a layer uses it', async () => {
    const { editor, pageId, node, component } = await paintedComponent(({ fills }) => ({
      strokes: [
        {
          ...imageFill(expectDefined(fills[0]?.imageHash, 'picture')),
          weight: 4,
          align: 'INSIDE'
        }
      ]
    }))
    const { graph } = editor
    const picture = shownHash(editor, node.id)
    graph.createNode('TEXT', component.id, {
      name: 'Label',
      text: 'Two words',
      styleRuns: [{ start: 0, length: 3, style: { fills: [imageFill(picture)] } }]
    })
    const other = graph.createNode('COMPONENT', pageId, { name: 'Row', componentKey: 'row' })
    const plain = graph.createNode('COMPONENT', pageId, { name: 'Box', componentKey: 'box' })
    graph.createNode('RECTANGLE', plain.id, { name: 'Cover' })
    const placed = expectDefined(graph.createInstance(plain.id, other.id), 'instance')
    editor.updateNodeWithUndo(placed.childIds[0], { fills: [imageFill(picture)] })

    const revision = await publish(graph)

    expect(storedText(revision)).not.toMatch(PASSING_NAME)
    expectNamedByBytes(revision)
    const shown = [...revision.graph.getAllNodes()].flatMap(layerMediaHashes)
    const painted = computeImageHash(expectDefined(graph.images.get(picture), 'bytes'))
    // Fill and stroke, the words, and the layer inside the instance.
    expect(shown.filter((hash) => hash === painted)).toHaveLength(4)
  })

  test('is not published without its pixels', async () => {
    const { editor, node } = await paintedComponent()
    const store = expectDefined(pictureStoreOf(editor.graph), 'painted pictures')
    const state = expectDefined(store.get(shownHash(editor, node.id)), 'state')
    const grid = expectDefined(state.grid, 'pixels').clone()
    store.spill(state)
    state.png = null
    await expect(publish(editor.graph)).rejects.toThrow(UnreadableImageError)

    state.grid = grid
    expectNamedByBytes(await publish(editor.graph))
  })
})

test('a library without a painted picture keeps names, layers, and bytes as they are', async () => {
  const { editor, pageId, node, hash } = pictureDocument()
  const component = editor.graph.createNode('COMPONENT', pageId, { componentKey: 'photo' })
  editor.graph.reparentNode(node.id, component.id)
  const revision = await publish(editor.graph)
  expect([...revision.graph.images]).toEqual([
    [hash, expectDefined(editor.graph.images.get(hash), 'bytes')]
  ])
  // Another picture painted elsewhere in the document changes nothing about it.
  const aside = editor.graph.createNode('RECTANGLE', pageId, {
    name: 'Aside',
    width: 300,
    height: 280,
    fills: [imageFill(hash)]
  })
  const session = await editor.pictures.open(aside.id)
  drawStroke(editor, [
    [40, 40],
    [250, 200]
  ])
  await session.close()
  const again = await createLibraryRevision({
    ...DS,
    graph: editor.graph,
    publishedAt: revision.manifest.publishedAt
  })
  expect(countedAnew(storedText(again))).toBe(countedAnew(storedText(revision)))
})
