import { beforeAll, describe, expect, test } from 'bun:test'

import { buildFigmaClipboardHTML } from '@open-pencil/core/clipboard'
import { parseFigmaClipboard } from '@open-pencil/fig/clipboard'
import { initCodec } from '@open-pencil/kiwi/fig/codec'
import { SceneGraph, type SceneNode } from '@open-pencil/scene-graph'
import { expectDefined } from '@open-pencil/test-support/assert'

/** Values no layer has, as an edit of someone else's may leave them. */
const wrong = (value: unknown) => value as never

beforeAll(initCodec)

function setup() {
  const graph = new SceneGraph()
  const page = graph.getPages()[0].id
  const layer = (name: string) =>
    graph.createNode('RECTANGLE', page, { name, width: 30, height: 20 })
  return { graph, copied: layer('Copied'), other: layer('Other') }
}

/** The names and widths of what a copy of `node` holds. */
async function copyOf(node: SceneNode, graph: SceneGraph) {
  const html = expectDefined(await buildFigmaClipboardHTML([node], graph), 'clipboard')
  const { nodes } = expectDefined(await parseFigmaClipboard(html), 'copied')
  return nodes.flatMap(({ name, size, type }) =>
    type === 'ROUNDED_RECTANGLE' || type === 'RECTANGLE' ? [{ name, width: size?.x }] : []
  )
}

const COPIED = [{ name: 'Copied', width: 30 }]

describe('copying from a document with values no record can hold', () => {
  test('copies a layer whose fills are none', async () => {
    const { graph, copied } = setup()
    copied.fills = wrong(null)
    expect(await copyOf(copied, graph)).toEqual(COPIED)
  })

  test.each<[string, (other: SceneNode, graph: SceneGraph) => void]>([
    ['no source', (other) => (other.source = wrong(null))],
    ['a source of numbers', (other) => (other.source = wrong({ format: 'fig', id: 5, fig: null }))],
    ['itself as its holder', (other) => (other.parentId = other.id)],
    ['a type that is none', (other) => (other.type = wrong('NOPE'))],
    [
      'a component that is gone',
      (other) => Object.assign(other, { type: 'INSTANCE', componentId: '9:9' })
    ]
  ])('copies a layer beside one with %s', async (_what, damage) => {
    const { graph, copied, other } = setup()
    damage(other, graph)
    expect(await copyOf(copied, graph)).toEqual(COPIED)
  })
})
