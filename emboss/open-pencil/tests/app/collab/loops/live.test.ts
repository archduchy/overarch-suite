/** What two honest people's edits, made at the same moment, may close into a loop on a board. */
import { afterEach, describe, expect, test } from 'bun:test'

import { resolvePlayState } from '@open-pencil/core'
import { SceneGraph } from '@open-pencil/scene-graph'
import { expectDefined } from '@open-pencil/test-support/assert'

import { createEditorStore, type EditorStore } from '@/app/editor/session'

import { endBoards, held, shared } from '#tests/helpers/collab/honest/board'
import { until } from '#tests/helpers/collab/until'

afterEach(endBoards)

const frame = (store: EditorStore, name: string) =>
  store.graph.createNode('FRAME', store.state.currentPageId, { name, width: 50, height: 50 }).id

const pageOf = (store: EditorStore) =>
  expectDefined(store.graph.getNode(store.state.currentPageId), 'shown page')

describe('edits of two people at once', () => {
  test('that put two frames into each other keep both on the page', async () => {
    const board = await shared((store) => ({ a: frame(store, 'A'), b: frame(store, 'B') }))
    const { a, b } = board.made
    board.host.reparentNodes([a], b)
    board.guest.reparentNodes([b], a)
    await board.settle()
    expect(held(board.guest.graph)).toEqual(held(board.host.graph))
    for (const store of [board.host, board.guest]) {
      const shown = store.graph.flattenTree(pageOf(store).id).map(({ node }) => node.id)
      expect(shown).toEqual(expect.arrayContaining([a, b]))
      expect(store.graph.getAbsolutePosition(a)).toBeDefined()
    }
  })

  test('that make two instances show each other leave both people editing', async () => {
    const board = await shared((store) => {
      const { graph } = store
      const set = graph.createNode('COMPONENT_SET', store.state.currentPageId)
      const [on] = ['On', 'Off'].map((State) =>
        graph.createNode('COMPONENT', set.id, { componentPropertyValues: { State } })
      )
      const instance = () =>
        expectDefined(graph.createInstance(on.id, store.state.currentPageId), 'instance').id
      return { x: instance(), y: instance(), other: frame(store, 'Other') }
    })
    const { x, y, other } = board.made
    board.host.graph.updateNode(x, { componentId: y })
    board.guest.graph.updateNode(y, { componentId: x })
    await board.settle()
    for (const { graph } of [board.host, board.guest]) {
      expect([graph.getNode(x)?.componentId, graph.getNode(y)?.componentId]).toEqual([y, x])
      const played = resolvePlayState(graph, x, new Map([['', { variants: { State: 'Off' } }]]))
      expect(played.getNode(x)).toBeDefined()
    }
    board.guest.updateNodeWithUndo(other, { width: 70 })
    await board.settle()
    expect(board.host.graph.getNode(other)?.width).toBe(70)
  })

  test('that delete the last two pages leave one new page both can draw on', async () => {
    const board = await shared(() => undefined)
    const two = board.host.addPage('Two')
    await board.settle()
    board.host.deletePage(two)
    board.guest.deletePage(board.page)
    const pages = (store: EditorStore) => store.graph.getPages().map(({ id }) => id)
    await until(() => pages(board.guest).length === 1 && !pages(board.guest).includes(two))
    // A second page would come from somebody else answering the same loss.
    await Bun.sleep(200)
    expect(pages(board.host)).toHaveLength(1)
    expect(pages(board.host)).not.toContain(board.page)
    expect(pages(board.guest)).toEqual(pages(board.host))
    const drawn = [board.host, board.guest].map((store) => {
      expect(pages(store)).toEqual([store.state.currentPageId])
      return store.createShape('RECTANGLE', 0, 0, 10, 10)
    })
    await until(() =>
      [board.host, board.guest].every(({ graph }) =>
        drawn.every((id) => graph.pageOf(id) === pages(board.host)[0])
      )
    )
    expect(board.refused).toEqual([])
  })
})

test('a document without pages opens with an empty one', () => {
  const graph = new SceneGraph()
  graph.deleteNode(graph.getPages()[0].id)
  const store = createEditorStore(graph)
  expect(graph.getPages().map(({ id }) => id)).toEqual([store.state.currentPageId])
  const shape = store.createShape('RECTANGLE', 0, 0, 10, 10)
  expect(graph.getNode(shape)?.parentId).toBe(store.state.currentPageId)
  store.dispose()
})
