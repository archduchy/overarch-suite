import { describe, expect, setDefaultTimeout, test } from 'bun:test'

import { open } from '#core-tests/helpers/fig/archive'
import { fixtureBytes, layerNamed, pageNamed } from '#core-tests/helpers/fig/patch'
import { saveTwice, WAYS } from '#core-tests/helpers/fig/resave'

import { buildFigmaClipboardHTML } from '@open-pencil/core/clipboard'
import { exportFigFile, populateAllFigPages } from '@open-pencil/core/io/formats/fig'
import type { SceneGraph, SceneNode } from '@open-pencil/scene-graph'

import { releaseFigArchive } from '#core/kiwi/fig/session/archive/access'

setDefaultTimeout(60_000)

/** Values no layer has, as an edit of someone else's may leave them. */
const wrong = (value: unknown) => value as never

const run = (style: Record<string, unknown>) => ({
  styleRuns: wrong([{ start: 0, length: 3, style }])
})

const definition = (fields: Record<string, unknown>) => ({
  componentPropertyDefinitions: wrong([
    { id: '9:1', name: 'Label', type: 'INSTANCE_SWAP', defaultValue: '', ...fields }
  ])
})

const measurement = (fields: Record<string, unknown>) => ({
  measurements: wrong([
    { id: 'm', start: null, end: null, offset: { type: 'INNER', relative: 0 }, ...fields }
  ])
})

/** Values that stop a layer's record as it is made, before anything checks them. */
const FAULTS: [string, Partial<SceneNode>][] = [
  ['a font style that is no text', run({ fontStyle: 5 })],
  ['a text style that is no text', run({ textStyleId: 5 })],
  ['font variations that are no list', run({ fontVariations: 5 })],
  ['font features that are no list', run({ fontFeatures: {} })],
  ['a run without a style', { styleRuns: wrong([{ start: 0, length: 3 }]) }],
  ['preferred values that are no list', definition({ preferredValues: 5 })],
  ['fills that are no list', { fills: wrong('red') }],
  ['effects with nothing in them', { effects: wrong([null]) }],
  ['a network without points', { vectorNetwork: wrong({}) }],
  ['no plugin data', { pluginData: wrong(null) }]
]

const addText = (graph: SceneGraph) =>
  graph.createNode('TEXT', graph.getPages()[0].id, {
    name: 'Words',
    text: 'Hello you',
    x: 40,
    y: 50,
    width: 80,
    height: 20,
    opacity: 0.5
  })

describe.each(WAYS)('a %s save of values that cannot be written', (way) => {
  test.each(FAULTS)('leaves out %s and keeps the layer', async (_what, fields) => {
    await saveTwice(
      way,
      (graph) => {
        Object.assign(addText(graph), fields)
        Object.assign(layerNamed(graph, 'Frame'), fields)
      },
      (graph) => {
        expect(layerNamed(graph, 'Words')).toMatchObject({
          type: 'TEXT',
          text: 'Hello you',
          x: 40,
          y: 50,
          opacity: 0.5
        })
        const frame = layerNamed(graph, 'Frame')
        expect(frame).toMatchObject({ type: 'FRAME', width: 200 })
        expect(graph.getChildren(frame.id).map(({ name }) => name)).toEqual(['A', 'B', 'C'])
      }
    )
  })

  test('keeps a text whose saved glyphs say not where they are', async () => {
    await saveTwice(
      way,
      (graph) => {
        const text = addText(graph)
        const { source } = text
        const derivedTextData = {
          baselines: [{ firstCharacter: 0 }],
          glyphs: [{ commandsBlob: 0, fontSize: 12, firstCharacter: 0, advance: 1 }]
        }
        graph.updateNode(text.id, {
          source: {
            ...source,
            format: 'fig',
            fig: { ...source.fig, rawNodeFields: { derivedTextData } }
          }
        })
      },
      (graph) => {
        expect(layerNamed(graph, 'Words').text).toBe('Hello you')
      }
    )
  })

  test('keeps the styles beside the one at fault', async () => {
    await saveTwice(
      way,
      (graph) => {
        addText(graph).styleRuns = [
          { start: 0, length: 2, style: { fontWeight: 700, fontVariations: wrong(5) } },
          { start: 6, length: 3, style: { italic: true } }
        ]
      },
      (graph) => {
        expect(layerNamed(graph, 'Words').styleRuns).toMatchObject([
          { start: 0, length: 2, style: { fontWeight: 700 } },
          { start: 6, length: 3, style: { italic: true } }
        ])
      }
    )
  })

  test('leaves out what a page and the document hold that cannot be written', async () => {
    await saveTwice(
      way,
      (graph) => {
        const [page] = graph.getPages()
        Object.assign(page, measurement({ start: 5 }), { guides: wrong([5]), flowStart: wrong(5) })
        const root = graph.getNode(graph.rootId)
        if (root) root.pluginData = wrong([{}])
        graph.updateNode(layerNamed(graph, 'Dot').id, { x: 310 })
      },
      (graph) => {
        expect(
          graph
            .getPages()
            .map(({ name }) => name)
            .slice(1)
        ).toEqual(['Library', 'Used', 'Bound'])
        expect(layerNamed(graph, 'Dot').x).toBe(310)
      }
    )
  })

  test('leaves the open document as it is', async () => {
    const graph = await open(await fixtureBytes())
    populateAllFigPages(graph)
    Object.assign(addText(graph), run({ fontVariations: 5 }))
    const [instance] = graph.getChildren(pageNamed(graph, 'Used').id)
    instance.componentId = layerNamed(graph, 'Dot').id
    if (way === 'whole') releaseFigArchive(graph)
    const before = structuredClone([...graph.nodes])
    await exportFigFile(graph)
    expect([...graph.nodes]).toEqual(before)
  })
})

test('a save that fails for another reason leaves what layers keep of their files', async () => {
  const graph = await open(await fixtureBytes())
  releaseFigArchive(graph)
  const layer = layerNamed(graph, 'A')
  layer.source.fig.rawNodeFields = { version: 5 }
  const { source } = layer
  graph.updateNode(layer.id, { source })
  const failing = {
    get documentName(): string {
      throw new Error('No name')
    }
  }
  await expect(exportFigFile(graph, failing)).rejects.toThrow('No name')
  expect(layerNamed(graph, 'A').source.fig.rawNodeFields).toEqual({ version: 5 })
})

test('copies layers whose values or component cannot be written', async () => {
  const graph = await open(await fixtureBytes())
  populateAllFigPages(graph)
  const text = Object.assign(addText(graph), run({ fontVariations: 5 }))
  const [instance] = graph.getChildren(pageNamed(graph, 'Used').id)
  instance.componentId = 'nowhere'
  expect(await buildFigmaClipboardHTML([text, instance], graph)).toContain('figma')
})

test('copies a layer from a ring of layers that hold each other', async () => {
  const graph = await open(await fixtureBytes())
  const [page] = graph.getPages()
  const [outer, inner] = ['Outer', 'Inner'].map((name) =>
    graph.createNode('FRAME', page.id, { name })
  )
  page.childIds = page.childIds.filter((id) => id !== outer.id && id !== inner.id)
  Object.assign(outer, { parentId: inner.id, childIds: [inner.id] })
  Object.assign(inner, { parentId: outer.id, childIds: [outer.id] })
  expect(await buildFigmaClipboardHTML([outer], graph)).toContain('figma')
})
