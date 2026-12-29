import { expect, test } from 'bun:test'
import { join } from 'node:path'

import { createEditor } from '@open-pencil/core'
import { exportFigFile, parseFigFile } from '@open-pencil/core/io/formats/fig'
import type { SceneGraph } from '@open-pencil/scene-graph'
import { createShaderEffect, withShaderPaints } from '@open-pencil/scene-graph/shaders'
import { expectDefined } from '@open-pencil/test-support/assert'
import { FIXTURES } from '@open-pencil/test-support/paths'

/** The variant `Size=Small` of the set `Panel`, and the instance of it with content in its slot. */
const VARIANT = '14:28'
const SET = '14:34'
const INSTANCE = '14:110'

/** Everything in the instance, by type, name and text. */
function contents(graph: SceneGraph, id = INSTANCE): unknown[] {
  return graph
    .getChildren(id)
    .map((node) => [node.type, node.name, node.text, contents(graph, node.id)])
}

/** Opens `slots.fig` and shows its second page, as the app does. */
async function openSlots() {
  const bytes = await Bun.file(join(FIXTURES, 'slots.fig')).bytes()
  const graph = await parseFigFile(bytes.slice().buffer, { populate: 'none' })
  const editor = createEditor({ graph })
  await editor.loadPageNodes(graph.getPages()[1].id)
  return { graph, editor }
}

/** A Shader effect on a new layer: a document with one is written whole rather than patched. */
function addShaderLayer(graph: SceneGraph): void {
  const { effect, shader } = createShaderEffect({ components: [{ type: 'WaveDistortion' }] })
  graph.images.set(shader.image, new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 7]))
  const node = graph.createNode('RECTANGLE', graph.getPages()[0].id, { effects: [effect] })
  graph.updateNode(node.id, { pluginData: withShaderPaints(node, [], [shader], [effect]) })
}

/** Two saves in a row, each from the file before it, show the instance as it is now. */
async function expectSavesKeep(graph: SceneGraph): Promise<void> {
  const shown = contents(graph)
  expect(JSON.stringify(shown)).toContain('Slot content')
  let live = graph
  for (let save = 0; save < 2; save++) {
    live = await parseFigFile((await exportFigFile(live)).slice().buffer, { populate: 'all' })
    expect(contents(live)).toEqual(shown)
    const variant = expectDefined(live.getNode(VARIANT), 'variant')
    const defined = variant.componentPropertyDefinitions.map(({ id }) => id)
    const assigned = live.getNode(INSTANCE)?.componentPropertyAssignments
    expect(Object.keys(assigned ?? {})).toEqual(defined)
  }
}

test.each(['patched', 'whole'])(
  'a %s save keeps the slot content of an instance whose variant is deleted',
  async (save) => {
    const { graph, editor } = await openSlots()
    editor.select([VARIANT])
    editor.deleteSelected()
    expect(graph.getNode(VARIANT)?.deletedFrom.at(-1)).toBe(SET)
    if (save === 'whole') addShaderLayer(graph)
    await expectSavesKeep(graph)
  }
)

test.each(['patched', 'whole'])(
  'a %s save keeps the slot content of an instance whose variant left its set',
  async (save) => {
    const { graph } = await openSlots()
    const set = expectDefined(graph.getNode(SET), 'set')
    graph.reparentNode(VARIANT, graph.getPages()[1].id)
    graph.updateNode(VARIANT, {
      componentPropertyDefinitions: structuredClone(
        set.componentPropertyDefinitions.filter((item) => item.type !== 'VARIANT')
      )
    })
    if (save === 'whole') addShaderLayer(graph)
    await expectSavesKeep(graph)
  }
)
