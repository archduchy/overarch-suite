import { describe, expect, test } from 'bun:test'

import { draftRoom } from '#collab/room/draft'
import { openCollabRoom } from '#collab/room/session'

import { SceneGraph, type SceneNode } from '@open-pencil/scene-graph'
import { sleep } from '@open-pencil/std/timing'
import { createMemoryRooms } from '@open-pencil/test-support/collab/memory-transport'

import { createRoomViewer } from '../helpers/viewer'

const LAYERS = 3000

function largeDocument() {
  const graph = new SceneGraph()
  const [page] = graph.getPages()
  const frames: SceneNode[] = []
  for (let index = 0; index < LAYERS / 2; index++) {
    const frame = graph.createNode('FRAME', page.id, { name: `Card ${index}` })
    graph.createNode('TEXT', frame.id, { name: `Title ${index}`, text: 'Hello' })
    frames.push(frame)
  }
  return { graph, page, frames }
}

/** What a tree holds, in order. */
function outline(graph: SceneGraph): string[] {
  const lines: string[] = []
  const visit = (id: string, depth: number) => {
    const node = graph.getNode(id)
    if (!node) return
    lines.push(`${' '.repeat(depth)}${id} ${node.name} ${node.x}`)
    for (const child of node.childIds) visit(child, depth + 1)
  }
  visit(graph.rootId, 0)
  return lines
}

describe('draftRoom', () => {
  test('lets the editor work while a large document is made ready, and shares what it did', async () => {
    const { graph, page, frames } = largeDocument()
    const owner = createRoomViewer(graph)
    const made = { isReady: false }
    const making = draftRoom(owner).finally(() => {
      made.isReady = true
    })
    let turns = 0
    // Early and late ones, so layers change both before and after they were written.
    for (let index = 0; !made.isReady; index++) {
      const frame = frames[(index * 37) % frames.length]
      const target = frames[(index * 37 + 5) % frames.length]
      if (graph.getNode(frame.id)) {
        if (index % 4 === 0) graph.updateNode(frame.id, { name: `Changed ${index}`, x: index })
        else if (index % 4 === 1) graph.createNode('RECTANGLE', frame.id, { name: `New ${index}` })
        else if (index % 4 === 2) graph.deleteNode(frame.id)
        else if (graph.getNode(target.id) && !graph.isDescendant(target.id, frame.id))
          graph.reparentNode(frame.id, target.id)
      }
      turns++
      await sleep(0)
    }
    const draft = await making
    expect(draft.isCurrent()).toBe(true)
    expect(turns).toBeGreaterThan(3)

    const rooms = createMemoryRooms()
    const sharer = openCollabRoom({ roomId: 'room', editor: owner, joinRoom: rooms.join, draft })
    sharer.shareDocument()
    const guest = createRoomViewer()
    const watcher = openCollabRoom({ roomId: 'room', editor: guest, joinRoom: rooms.join })
    await rooms.settle()

    expect(outline(guest.graph)).toEqual(outline(graph))
    expect(guest.graph.getPages().map(({ id }) => id)).toEqual([page.id])
    watcher.dispose()
    sharer.dispose()
  })

  test('says when another document came into the editor meanwhile', async () => {
    const { graph } = largeDocument()
    const editor = createRoomViewer(graph)
    const making = draftRoom(editor)
    editor.graph = new SceneGraph()
    const draft = await making
    expect(draft.isCurrent()).toBe(false)
  })
})
