import { describe, expect, setDefaultTimeout, test } from 'bun:test'

import { open } from '#core-tests/helpers/fig/archive'
import { fixtureBytes, layerNamed } from '#core-tests/helpers/fig/patch'
import { type Way, WAYS } from '#core-tests/helpers/fig/resave'

import { exportFigFile } from '@open-pencil/core/io/formats/fig'
import type { FigLeftOutValue } from '@open-pencil/fig'
import type { SceneGraph } from '@open-pencil/scene-graph'

import { releaseFigArchive } from '#core/kiwi/fig/session/archive/access'

setDefaultTimeout(60_000)

/** Values no layer has, as an edit of someone else's may leave them. */
const wrong = (value: unknown) => value as never

/** What a save of the fixture tells it left out, once `edit` changed the document. */
async function toldOf(way: Way, edit: (graph: SceneGraph) => void) {
  const graph = await open(await fixtureBytes())
  edit(graph)
  if (way === 'whole') releaseFigArchive(graph)
  const told: (readonly FigLeftOutValue[])[] = []
  await exportFigFile(graph, { onLeftOut: (values) => told.push(values) })
  return told
}

const FAULTS: [string, string, (graph: SceneGraph) => void][] = [
  [
    'a value the format has no room for',
    'opacity',
    (graph) => (layerNamed(graph, 'A').opacity = wrong('half'))
  ],
  ['a list that is none', 'fills', (graph) => (layerNamed(graph, 'A').fills = wrong('red'))],
  ['an effect that is none', 'effects', (graph) => (layerNamed(graph, 'A').effects = wrong([null]))]
]

describe.each(WAYS)('what a %s save says it left out', (way) => {
  test.each(FAULTS)('names the layer and field of %s, once', async (_what, field, fault) => {
    const told = await toldOf(way, (graph) => {
      graph.updateNode(layerNamed(graph, 'A').id, { visible: false })
      fault(graph)
    })
    expect(told).toEqual([[{ name: 'A', field }]])
  })

  test('names none for a layer whose name is no text', async () => {
    const [told] = await toldOf(way, (graph) => {
      const layer = layerNamed(graph, 'A')
      graph.updateNode(layer.id, { opacity: 0.5 })
      layer.fills = wrong('red')
      layer.name = wrong(5)
    })
    expect(told).toContainEqual({ name: '', field: 'fills' })
  })

  test('is nothing for a sound document', async () => {
    expect(await toldOf(way, () => undefined)).toEqual([])
    const renamed = await toldOf(way, (graph) =>
      graph.updateNode(layerNamed(graph, 'A').id, { name: 'Renamed' })
    )
    expect(renamed).toEqual([])
  })
})
