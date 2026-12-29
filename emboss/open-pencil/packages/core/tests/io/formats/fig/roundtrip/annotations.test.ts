import { beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'

import { open } from '#core-tests/helpers/fig/archive'
import { fixtureBytes, layerNamed, recordsOf } from '#core-tests/helpers/fig/patch'

import { createEditor } from '@open-pencil/core'
import { exportFigFile } from '@open-pencil/core/io/formats/fig'
import { initCodec } from '@open-pencil/kiwi/fig/codec'
import type { SceneGraph } from '@open-pencil/scene-graph'

setDefaultTimeout(60_000)
beforeAll(async () => {
  await initCodec()
})

const NOTE = { text: 'Pinned', properties: ['width' as const, 'fills' as const], categoryId: null }

const measurementsOf = (graph: SceneGraph) => graph.getPages()[0].measurements

describe('annotations and measurements in .fig files', () => {
  test('a new document keeps notes, categories and measurements', async () => {
    const editor = createEditor()
    const pageId = editor.state.currentPageId
    const a = editor.graph.createNode('FRAME', pageId, { name: 'A' })
    const b = editor.graph.createNode('FRAME', pageId, { name: 'B', x: 300 })
    const [development] = editor.annotationCategories()
    editor.addAnnotation(a.id, { ...NOTE, categoryId: development.id })
    editor.addMeasurement(
      { nodeId: a.id, side: 'RIGHT' },
      { nodeId: b.id, side: 'LEFT' },
      { type: 'OUTER', fixed: 12 }
    )

    const saved = await exportFigFile(editor.graph)
    const records = [...recordsOf(saved).values()]
    expect(records.find((record) => record.name === 'A')?.annotations).toMatchObject([
      { label: 'Pinned', properties: [{ type: 'WIDTH' }, { type: 'FILL' }] }
    ])
    const reopened = await open(saved)
    expect(layerNamed(reopened, 'A').annotations).toEqual([{ ...NOTE, categoryId: development.id }])
    expect(reopened.getNode(reopened.rootId)?.annotationCategories).toHaveLength(4)
    expect(measurementsOf(reopened)).toMatchObject([
      {
        start: { nodeId: layerNamed(reopened, 'A').id, side: 'RIGHT' },
        end: { nodeId: layerNamed(reopened, 'B').id, side: 'LEFT' },
        offset: { type: 'OUTER', fixed: 12 }
      }
    ])
  })

  test('patched saves add, keep and remove them, and change nothing else', async () => {
    const bytes = await fixtureBytes()
    const graph = await open(bytes)
    const editor = createEditor({ graph })
    const layer = layerNamed(graph, 'A')
    expect(editor.addAnnotation(layer.id, NOTE)).toBe(0)
    editor.addMeasurement({ nodeId: layer.id, side: 'LEFT' }, { nodeId: layer.id, side: 'RIGHT' })
    const first = await exportFigFile(graph)
    const before = recordsOf(bytes)
    const changed = [...recordsOf(first)]
      .filter(([guid, record]) => {
        const { annotations: _annotations, measurements: _measurements, ...rest } = record
        const { ...old } = before.get(guid)
        return !Bun.deepEquals(rest, old)
      })
      .map(([guid]) => guid)
    expect(changed).toEqual([])

    const second = await open(first)
    expect(layerNamed(second, 'A').annotations).toEqual([NOTE])
    expect(layerNamed(second, 'A').source.editedFields).not.toContain('annotations')
    expect(measurementsOf(second)).toHaveLength(1)
    // An edit elsewhere leaves both as they were saved.
    second.updateNode(layerNamed(second, 'A').id, { opacity: 0.5 })
    const third = await open(await exportFigFile(second))
    expect(layerNamed(third, 'A').annotations).toEqual([NOTE])
    expect(measurementsOf(third)).toEqual(measurementsOf(second))

    const last = createEditor({ graph: third })
    last.removeAnnotation(layerNamed(third, 'A').id, 0)
    last.removeMeasurement(measurementsOf(third)[0].id)
    const fourth = await open(await exportFigFile(third))
    expect(layerNamed(fourth, 'A').annotations).toEqual([])
    expect(measurementsOf(fourth)).toEqual([])
  })
})
