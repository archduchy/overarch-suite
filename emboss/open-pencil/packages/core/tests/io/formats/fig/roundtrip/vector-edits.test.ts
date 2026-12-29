import { afterEach, beforeAll, describe, expect, test } from 'bun:test'

import { createEditorWithRenderer, disposeFlattenEditors } from '#core-tests/helpers/flatten'
import { round } from 'es-toolkit'

import { createEditor, type Editor } from '@open-pencil/core'
import { DEFAULT_SHAPE_FILL } from '@open-pencil/core/constants'
import { exportFigFile, parseFigFile } from '@open-pencil/core/io/formats/fig'
import { initCodec } from '@open-pencil/kiwi/fig/codec'
import type { VectorNetwork } from '@open-pencil/scene-graph'
import { parseSVGPath } from '@open-pencil/scene-graph/parse-path'
import { expectDefined } from '@open-pencil/test-support/assert'

beforeAll(initCodec)
afterEach(disposeFlattenEditors)

/** A filled 100 × 100 square named "Path", open for editing. */
function editing() {
  const editor = createEditor()
  const { id } = editor.graph.createNode('VECTOR', editor.state.currentPageId, {
    name: 'Path',
    width: 100,
    height: 100,
    fills: [DEFAULT_SHAPE_FILL],
    vectorNetwork: parseSVGPath('M0 0 L100 0 L100 100 L0 100 Z', 'NONZERO')
  })
  editor.enterNodeEditMode(id)
  return editor
}

function networkIn(nodes: Editor['graph']): VectorNetwork {
  const layer = [...nodes.getAllNodes()].find(({ name }) => name === 'Path')
  return expectDefined(expectDefined(layer, 'layer').vectorNetwork, 'network')
}

/** What a path draws: its points, which the file keeps as 32-bit numbers, how they connect, and what each region encloses and paints. */
function drawn({ vertices, segments, regions }: VectorNetwork) {
  return {
    vertices: vertices.map(({ x, y }) => [round(x, 3), round(y, 3)]),
    segments: segments.map(({ start, end }) => [start, end]),
    regions: regions.map(({ loops, windingRule, fills }) => ({
      loops,
      windingRule,
      paints: fills?.length
    }))
  }
}

async function reopened(editor: Editor) {
  const saved = drawn(networkIn(editor.graph))
  const bytes = await exportFigFile(editor.graph)
  return { saved, opened: drawn(networkIn(await parseFigFile(bytes.slice().buffer))) }
}

describe('vector edits in .fig files', () => {
  test('a shape cut in two reopens as two closed pieces', async () => {
    const editor = editing()
    editor.nodeEditCutAcross({ x: 40, y: -10 }, { x: 40, y: 110 })
    const { saved, opened } = await reopened(editor)
    expect(saved.regions).toHaveLength(2)
    expect(opened).toEqual(saved)
  })

  test('a path opened with the Cut tool reopens open', async () => {
    const editor = editing()
    editor.nodeEditCutAt(50, 0)
    const { saved, opened } = await reopened(editor)
    expect(saved.vertices).toHaveLength(6)
    expect(opened).toEqual(saved)
  })

  test('an area emptied with the paint bucket reopens empty', async () => {
    const editor = editing()
    editor.nodeEditCutAcross({ x: 40, y: -10 }, { x: 40, y: 110 })
    editor.nodeEditPaintAt(20, 50)
    const { saved, opened } = await reopened(editor)
    expect(new Set(saved.regions.map(({ paints }) => paints))).toEqual(new Set([0, undefined]))
    expect(opened).toEqual(saved)
  })
  test('an offset shape reopens with its new outline', async () => {
    const { editor } = await createEditorWithRenderer()
    const star = editor.graph.createNode('STAR', editor.state.currentPageId, {
      name: 'Path',
      width: 100,
      height: 100
    })
    editor.startPathAdjustment([star], 'offset')?.update({ amount: 6, join: 'ROUND' })
    const { saved, opened } = await reopened(editor)
    expect(saved.regions).toHaveLength(1)
    expect(opened).toEqual(saved)
  })

  test('shapes joined with the shape builder reopen as one', async () => {
    const { editor } = await createEditorWithRenderer()
    const circles = [0, 50].map((x) =>
      editor.graph.createNode('ELLIPSE', editor.state.currentPageId, {
        name: 'Path',
        x,
        width: 100,
        height: 100
      })
    )
    editor.select(circles.map(({ id }) => id))
    editor.shapeBuilderBegin(10, 50)
    editor.shapeBuilderDrag(140, 50)
    expect(editor.shapeBuilderEnd()).toBe(true)
    const { saved, opened } = await reopened(editor)
    expect(saved.regions).toHaveLength(1)
    expect(opened).toEqual(saved)
  })
})
