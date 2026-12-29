import { expect, test } from 'bun:test'

import { createEditor } from '@open-pencil/core'
import { exportFigFile, readFigFile } from '@open-pencil/core/io/formats/fig'
import { initCodec } from '@open-pencil/kiwi/fig/codec'
import type { SceneGraph } from '@open-pencil/scene-graph'
import { colorToFill, parseColor } from '@open-pencil/scene-graph/color'
import { expectDefined } from '@open-pencil/test-support/assert'

/** A card whose picture is an instance that a property swaps, with ids as a file gives them. */
function cards(color: string) {
  const editor = createEditor()
  const { graph } = editor
  const page = graph.getPages()[0].id
  const picture = graph.createNodeWithId('7:1', 'COMPONENT', page, {
    name: 'Picture',
    fills: [colorToFill(parseColor(color))]
  })
  const card = graph.createNodeWithId('7:2', 'COMPONENT', page, {
    name: 'Card',
    componentPropertyDefinitions: [
      { id: '7:9', name: 'Picture', type: 'INSTANCE_SWAP', defaultValue: picture.id }
    ]
  })
  const shown = expectDefined(graph.createInstance(picture.id, card.id))
  graph.updateNode(shown.id, {
    componentPropertyReferences: [{ propertyId: '7:9', field: 'INSTANCE_SWAP' }]
  })
  const placed = expectDefined(graph.createInstance(card.id, page))
  graph.updateNode(placed.id, { componentPropertyAssignments: { '7:9': picture.id } })
  return { editor, placed }
}

function pictureColor(graph: SceneGraph, id: string) {
  const picture = expectDefined(graph.getChildren(id)[0])
  return { component: picture.componentId, color: picture.fills[0]?.color }
}

test('a pasted instance keeps its picture where the document has a component of that id', async () => {
  await initCodec()
  const source = cards('#00ff00')
  const target = cards('#ff0000')
  source.editor.select([source.placed.id])
  const { snapshot } = await source.editor.prepareCopy()

  await target.editor.pasteSnapshot(expectDefined(snapshot))

  const [pasted] = target.editor.state.selectedIds
  const { graph } = target.editor
  const shown = pictureColor(graph, pasted)
  expect(shown.component).not.toBe('7:1')
  expect(graph.getNode(pasted)?.componentPropertyAssignments).toEqual({
    '7:9': expectDefined(shown.component)
  })
  const saved = await readFigFile(new File([(await exportFigFile(graph)).slice()], 'pasted.fig'))
  for (const each of [graph, saved]) {
    expect(pictureColor(each, pasted).color).toMatchObject({ r: 0, g: 1, b: 0 })
    expect(pictureColor(each, target.placed.id).color).toMatchObject({ r: 1, g: 0, b: 0 })
  }
  source.editor.dispose()
  target.editor.dispose()
})
