/** Undo of a deleted component on a board whose host never opened the page that uses it. */
import { afterEach, expect, test } from 'bun:test'

import { exportFigFile, parseFigFile } from '@open-pencil/core/io/formats/fig'
import { SceneGraph } from '@open-pencil/scene-graph'
import { expectDefined } from '@open-pencil/test-support/assert'

import type { EditorStore } from '@/app/editor/session'

import { endBoards, shared } from '#tests/helpers/collab/honest/board'

afterEach(endBoards)

const named = (store: EditorStore, name: string) =>
  [...store.graph.getAllNodes()].find((node) => node.name === name)

/** A file with a Button on its first page, open in the host's editor, and a use on a second. */
async function openButtonFile(store: EditorStore) {
  const source = new SceneGraph()
  const button = source.createNode('COMPONENT', source.getPages()[0].id, { name: 'Button', x: 40 })
  source.createNode('TEXT', button.id, { name: 'Label', text: 'Go' })
  source.createInstance(button.id, source.addPage('Screens').id, { name: 'Use' })
  const bytes = await exportFigFile(source)
  store.replaceGraph(await parseFigFile(bytes.slice().buffer, { populate: 'first-page' }))
  store.state.currentPageId = store.graph.getPages()[0].id
  return expectDefined(named(store, 'Button'), 'component').id
}

test.each(['host', 'guest'] as const)(
  'the %s takes back a component it deleted from under a page the host never opened',
  async (who) => {
    const board = await shared(openButtonFile)
    const { host, guest, made: button, page } = board
    const actor = who === 'host' ? host : guest
    actor.select([button])
    actor.deleteSelected()
    await board.settle()
    const screens = expectDefined(host.graph.getPages()[1], 'page').id
    expect(actor.graph.getNode(button)?.deletedFrom).toEqual([page])

    const inPlace = async (parent: string | undefined) => {
      await board.sound()
      for (const { graph } of [host, guest]) {
        const [use] = graph.getChildren(screens)
        expect([use.type, use.componentId]).toEqual(['INSTANCE', button])
        expect(graph.getChildren(use.id).map((layer) => layer.text)).toEqual(['Go'])
        const layer = expectDefined(graph.getNode(button), 'component')
        if (parent) expect([layer.parentId, layer.deletedFrom, layer.x]).toEqual([parent, [], 40])
        else expect(layer.deletedFrom).toEqual([page])
      }
    }
    actor.undoAction()
    await inPlace(page)
    actor.redoAction()
    await inPlace(undefined)
    actor.undoAction()
    await inPlace(page)
  }
)
