import { describe, expect, test } from 'bun:test'

import { figArchiveOf } from '#fig-tests/helpers/fig-fixtures'

import { createFigDocumentSession } from '@open-pencil/fig'
import type { NodeChange } from '@open-pencil/kiwi/fig/codec'
import type { SceneGraph } from '@open-pencil/scene-graph'
import { expectDefined } from '@open-pencil/test-support/assert'
import { guid } from '@open-pencil/test-support/fig/guid'
import { namesUnder } from '@open-pencil/test-support/fig/traversal'

const at = (parent: number, position = '!') => ({ guid: guid(parent), position })
const size = { x: 10, y: 10 }

/**
 * A button on the first page, and on the second an instance that changes its label and its dot.
 * A card inside a frame on the second page, which an instance on the internal page uses.
 */
const records: NodeChange[] = [
  { guid: guid(0), type: 'DOCUMENT' },
  { guid: guid(1), type: 'CANVAS', name: 'First', parentIndex: at(0, '!') },
  { guid: guid(2), type: 'CANVAS', name: 'Second', parentIndex: at(0, '"') },
  { guid: guid(3), type: 'CANVAS', name: 'Internal', internalOnly: true, parentIndex: at(0, '#') },
  { guid: guid(10), type: 'SYMBOL', name: 'Button', size, parentIndex: at(1, '!') },
  {
    guid: guid(11),
    type: 'TEXT',
    name: 'Label',
    size,
    parentIndex: at(10, '!'),
    textData: { characters: 'Go' }
  },
  { guid: guid(12), type: 'FRAME', name: 'Box', size, parentIndex: at(10, '"') },
  { guid: guid(13), type: 'RECTANGLE', name: 'Dot', size, parentIndex: at(12, '!') },
  {
    guid: guid(20),
    type: 'INSTANCE',
    name: 'Copy',
    size,
    parentIndex: at(2, '!'),
    symbolData: {
      symbolID: guid(10),
      symbolOverrides: [
        { guidPath: { guids: [guid(11)] }, textData: { characters: 'Mine' } },
        { guidPath: { guids: [guid(13)] }, opacity: 0.5 }
      ]
    }
  } as NodeChange,
  { guid: guid(21), type: 'FRAME', name: 'Holder', size, parentIndex: at(2, '"') },
  {
    guid: guid(22),
    type: 'SYMBOL',
    name: 'Card',
    size,
    transform: { m00: 1, m01: 0, m02: 30, m10: 0, m11: 1, m12: 40 },
    parentIndex: at(21, '!')
  },
  { guid: guid(23), type: 'RECTANGLE', name: 'Picture', size, parentIndex: at(22, '!') },
  {
    guid: guid(30),
    type: 'INSTANCE',
    name: 'Kept',
    size,
    parentIndex: at(3, '!'),
    symbolData: { symbolID: guid(22) }
  }
]

/** Opens the file with its first page, edits it, and hands on a live or a resumed session. */
async function editedSession(resumed: boolean, edit: (graph: SceneGraph) => void) {
  const bytes = await figArchiveOf(records)
  const opened = createFigDocumentSession(bytes)
  opened.loadPage('1:1')
  edit(opened.graph)
  if (!resumed) return opened
  return createFigDocumentSession(
    bytes,
    {},
    { graph: opened.graph, checkpoint: opened.checkpoint() }
  )
}

const named = (graph: SceneGraph, parentId: string, name: string) =>
  graph.getChildren(parentId).find((node) => node.name === name)

describe.each([
  ['live', false],
  ['resumed', true]
])('a page a %s session loads after an edit', (_, resumed) => {
  const wrap = (graph: SceneGraph, id: string, name: string) => {
    const layer = expectDefined(graph.getNode(id))
    const group = graph.createNode('FRAME', layer.parentId ?? '', { name })
    graph.reparentNode(id, group.id)
  }
  test.each<[string, (graph: SceneGraph) => void, string[]]>([
    ['deleted a layer its instance changes', (graph) => graph.deleteNode('1:11'), ['Box', 'Dot']],
    ['deleted the frame around one', (graph) => graph.deleteNode('1:12'), ['Label']],
    ['moved one to its page', (graph) => graph.reparentNode('1:11', '1:1'), ['Box', 'Dot']],
    [
      'put one in a new frame',
      (graph) => wrap(graph, '1:11', 'Group'),
      ['Box', 'Dot', 'Group', 'Label']
    ],
    [
      'took one out of its frame',
      (graph) => graph.reparentNode('1:13', '1:10'),
      ['Label', 'Box', 'Dot']
    ],
    [
      'changed the type of one',
      (graph) => graph.updateNode('1:13', { type: 'ELLIPSE' }),
      ['Label', 'Box', 'Dot']
    ]
  ])('that %s shows the component as it is now', async (_, edit, expected) => {
    const session = await editedSession(resumed, edit)
    session.loadPage('1:2')
    const { graph } = session
    expect(namesUnder(graph, '1:10')).toEqual(expected)
    expect(namesUnder(graph, '1:20')).toEqual(expected)
  })

  test('keeps what the instance changes on layers that moved inside the component', async () => {
    const session = await editedSession(resumed, (graph) => {
      wrap(graph, '1:11', 'Group')
      graph.reparentNode('1:13', '1:10')
    })
    session.loadPage('1:2')
    const { graph } = session
    const group = expectDefined(named(graph, '1:20', 'Group'))
    expect(named(graph, group.id, 'Label')?.text).toBe('Mine')
    expect(named(graph, '1:20', 'Dot')?.opacity).toBe(0.5)
  })

  test('does not load once the page itself is deleted, and loads when it is back', async () => {
    const session = await editedSession(resumed, (graph) => graph.deleteNode('1:2'))
    session.loadPage('1:2')
    const { graph } = session
    expect(session.loadedPageIds.has('1:2')).toBe(false)
    graph.createNodeWithId('1:2', 'CANVAS', graph.rootId, { name: 'Second' })
    session.loadPage('1:2')
    expect(namesUnder(graph, '1:2')).toEqual([
      'Copy',
      'Label',
      'Box',
      'Dot',
      'Holder',
      'Card',
      'Picture'
    ])
  })

  test('builds a component of a deleted page on the internal page until that page is back', async () => {
    const before = await editedSession(resumed, (graph) => graph.deleteNode('1:2'))
    before.loadPage('1:3')
    const { graph } = before
    expect(graph.getNode('1:22')).toMatchObject({ parentId: '1:3', deletedFrom: ['1:2'] })
    expect(namesUnder(graph, '1:30')).toEqual(['Picture'])
    expect(graph.getNode('1:21')).toBeUndefined()

    const session = createFigDocumentSession(
      await figArchiveOf(records),
      {},
      { graph, checkpoint: before.checkpoint() }
    )
    graph.createNodeWithId('1:2', 'CANVAS', graph.rootId, { name: 'Second' })
    session.loadPage('1:2')
    expect(graph.getNode('1:22')).toMatchObject({
      parentId: '1:21',
      deletedFrom: [],
      x: 30,
      y: 40
    })
    expect(graph.getChildren('1:3').map(({ name }) => name)).toEqual(['Kept'])
  })
})
