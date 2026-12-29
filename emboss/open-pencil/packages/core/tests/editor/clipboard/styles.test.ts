import { expect, test } from 'bun:test'

import { createEditor } from '@open-pencil/core'
import { exportFigFile, readFigFile } from '@open-pencil/core/io/formats/fig'
import { initCodec } from '@open-pencil/kiwi/fig/codec'
import { createDefaultSourceMetadata } from '@open-pencil/scene-graph/node-defaults'
import { expectDefined } from '@open-pencil/test-support/assert'

test('a text with a style pasted into another document leaves a document that saves', async () => {
  await initCodec()
  const source = createEditor()
  const page = source.graph.getPages()[0].id
  source.graph.createNodeWithId('style:price', 'TEXT', page, {
    name: 'Price',
    sharedStyleType: 'TEXT',
    internalOnly: true,
    fontSize: 28,
    source: { ...createDefaultSourceMetadata(), id: 'style:price' }
  })
  const label = source.graph.createNode('TEXT', page, {
    name: 'Label',
    text: '250',
    fontSize: 28,
    textStyleId: 'style:price'
  })
  source.select([label.id])
  const { snapshot } = await source.prepareCopy()
  const target = createEditor()

  await target.pasteSnapshot(expectDefined(snapshot))

  for (const [id, node] of target.graph.nodes) expect(node.id).toBe(id)
  const styles = [...target.graph.getAllNodes()].filter((node) => node.sharedStyleType === 'TEXT')
  expect(styles.map((style) => style.name)).toEqual(['Price'])
  const saved = await exportFigFile(target.graph)
  const reopened = await readFigFile(new File([saved.slice()], 'pasted.fig'))
  const pasted = [...reopened.getAllNodes()].find((node) => node.name === 'Label')
  expect(pasted?.textStyleId).toBeTruthy()

  target.undo.undo()
  expect([...target.graph.getAllNodes()].some((node) => node.name === 'Price')).toBe(false)
  source.dispose()
  target.dispose()
})
