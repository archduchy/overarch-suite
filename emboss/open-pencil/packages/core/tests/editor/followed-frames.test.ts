import { afterEach, describe, expect, test } from 'bun:test'

import { createEditor, type Editor } from '@open-pencil/core'
import { drawingAllowance, limitFollowedDrawing, type SceneNode } from '@open-pencil/scene-graph'
import { createMeshPaint, uniformMesh, withMeshPaints } from '@open-pencil/scene-graph/mesh'
import { createShaderPaint, withShaderPaints } from '@open-pencil/scene-graph/shaders'
import { sleep } from '@open-pencil/std/timing'

const RED = { r: 1, g: 0, b: 0, a: 1 }
const BLUE = { r: 0, g: 0, b: 1, a: 0.5 }
const MB = 1024 * 1024
const COUNT = 6

/** Mesh and shader paints, each as a layer's own fields and drawn at once when asked. */
const KINDS = {
  'a mesh': {
    paint: () => {
      const { paint, mesh } = createMeshPaint(uniformMesh(2, 2, (column) => (column ? BLUE : RED)))
      return {
        image: mesh.image,
        ...fields(paint, (node, fills) => withMeshPaints(node, fills, [mesh]))
      }
    },
    settle: (editor: Editor) => editor.settleMeshFrames()
  },
  'a shader': {
    paint: () => {
      const { paint, shader } = createShaderPaint({ components: [{ type: 'Aurora' }] })
      return {
        image: shader.image,
        ...fields(paint, (node, fills) => withShaderPaints(node, fills, [shader]))
      }
    },
    settle: (editor: Editor) => editor.settleShaderFrames()
  }
}
type Fills = SceneNode['fills']
function fields(
  paint: Fills[number],
  data: (node: Pick<SceneNode, 'pluginData'>, fills: Fills) => SceneNode['pluginData']
) {
  return { fills: [paint], pluginData: data({ pluginData: [] }, [paint]) }
}

const ends: (() => void)[] = []
afterEach(() => {
  for (const end of ends.splice(0)) end()
})

function board(limit = 256 * MB) {
  const editor = createEditor()
  editor.setShaderRasterizer({
    render: (_preset, size) => Promise.resolve(new Uint8Array(size.width))
  })
  const { graph } = editor
  ends.push(limitFollowedDrawing(graph, drawingAllowance(graph, limit)), () => editor.dispose())
  /** What this copy of the document does to layers and does not only draw for itself. */
  const own = { writes: 0 }
  ends.push(
    editor.onEditorEvent('node:updated', () => {
      if (!graph.isApplyingPeerChanges) own.writes++
    })
  )
  const page = graph.getPages()[0].id
  /** What someone else on the board does. */
  const theirs = <T>(change: () => T) => graph.applyPeerChangesDuring(change)
  return { editor, graph, page, own, theirs }
}
const size = { width: 200, height: 100 }

describe.each(Object.entries(KINDS))(
  'the pictures of %s someone else puts on a board',
  (_kind, kind) => {
    test('are theirs to give to layers that share one', async () => {
      const { editor, graph, page, own, theirs } = board()
      const { image, ...paint } = kind.paint()
      graph.images.set(image, new Uint8Array(10))
      const layers = theirs(() =>
        Array.from({ length: COUNT }, (_, at) =>
          graph.createNode('RECTANGLE', page, { ...size, width: 100 + at, ...paint })
        )
      )
      await kind.settle(editor)
      theirs(() => layers.forEach(({ id }) => graph.updateNode(id, { height: 90 })))
      await kind.settle(editor)
      expect([...graph.images.keys()]).toEqual([image])
      expect(graph.images.get(image)).toHaveLength(10)
      expect(own.writes).toBe(0)
    })

    test('are drawn here without a word to the others', async () => {
      const { editor, graph, page, own, theirs } = board()
      const { image, ...paint } = kind.paint()
      theirs(() => graph.createNode('RECTANGLE', page, { ...size, ...paint }))
      await kind.settle(editor)
      expect(graph.images.get(image)?.length).toBeGreaterThan(100)
      expect(own.writes).toBe(0)
    })

    test('come to no more than the limit', async () => {
      const { editor, graph, page, theirs } = board(1000)
      theirs(() => {
        for (let at = 0; at < COUNT; at++) {
          const { image: _image, ...paint } = kind.paint()
          graph.createNode('RECTANGLE', page, { ...size, ...paint })
        }
      })
      await kind.settle(editor)
      const bytes = [...graph.images.values()].reduce((sum, image) => sum + image.length, 0)
      expect(bytes).toBeLessThanOrEqual(1000)
    })

    test('make room for others once no layer shows them, also in a room opened again', async () => {
      const { editor, graph, page, theirs } = board(1000)
      const put = async () => {
        const { image, ...paint } = kind.paint()
        const { id } = theirs(() => graph.createNode('RECTANGLE', page, { ...size, ...paint }))
        await kind.settle(editor)
        return { id, image }
      }
      const kept: string[] = []
      for (let at = 0; at < COUNT; at++) kept.push((await put()).id)
      const bytes = () => [...graph.images.values()].reduce((sum, image) => sum + image.length, 0)
      expect(bytes()).toBeGreaterThan(0)
      expect(bytes()).toBeLessThanOrEqual(1000)

      // What is kept counts in the next room too.
      ends.push(limitFollowedDrawing(graph, drawingAllowance(graph, 1000)))
      const full = await put()
      expect(bytes()).toBeLessThanOrEqual(1000)

      theirs(() => [...kept, full.id].forEach((id) => graph.deleteNode(id)))
      ends.push(limitFollowedDrawing(graph, drawingAllowance(graph, 1000)))
      expect(bytes()).toBe(0)
      expect(graph.images.has((await put()).image)).toBe(true)
    })

    test('are drawn and recorded for what is changed here', async () => {
      const { editor, graph, page, own, theirs } = board()
      const { image, ...paint } = kind.paint()
      const [first] = theirs(() =>
        [0, 1].map(() => graph.createNode('RECTANGLE', page, { ...size, ...paint }))
      )
      await kind.settle(editor)
      editor.updateNodeWithUndo(first.id, { width: 300 }, 'Resize')
      const before = own.writes
      await kind.settle(editor)
      expect(own.writes).toBeGreaterThan(before)
      const now = graph.getNode(first.id)?.fills[0].imageHash ?? ''
      expect(now).not.toBe(image)
      expect(graph.images.has(now)).toBe(true)
    })
  }
)

describe('mesh pictures of layers someone else puts on a board', () => {
  function putMany() {
    const { editor, graph, page, theirs } = board()
    const put = () => {
      const { image, ...paint } = KINDS['a mesh'].paint()
      graph.createNode('RECTANGLE', page, { ...size, ...paint })
      return image
    }
    theirs(() => Array.from({ length: COUNT }, put))
    return { editor, graph, put }
  }

  test('are drawn one at a time, with time for everything else between', async () => {
    const { graph } = putMany()
    const seen = new Set<number>()
    while (graph.images.size < COUNT) {
      seen.add(graph.images.size)
      await sleep(1)
    }
    expect([...seen]).toEqual(Array.from({ length: COUNT }, (_, count) => count))
  })

  test('come after those of the person here', async () => {
    const { graph, put } = putMany()
    const own = put()
    while (!graph.images.has(own)) await sleep(1)
    expect(graph.images.size).toBe(1)
  })

  test('are drawn without a rest once they are waited for', async () => {
    const { editor, graph } = putMany()
    await editor.settleMeshFrames()
    expect(graph.images.size).toBe(COUNT)
  })
})
