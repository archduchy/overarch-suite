import { describe, expect, test } from 'bun:test'

import { difference } from 'es-toolkit'
import * as v from 'valibot'

import {
  canonicalLibraryNode,
  createLibraryRevision,
  deserializePublishedRevision,
  describeSnapshotAssets,
  discoverPublishableLibraryChanges,
  extractLibrarySnapshot,
  libraryRevisionId,
  readLibraryRevision,
  storedLibraryRevisionSchema
} from '@open-pencil/core/library'
import { SceneGraph, type SceneNode } from '@open-pencil/scene-graph'
import type { PrototypeInteraction } from '@open-pencil/scene-graph/prototype'

import published from './fixtures/first-format-3.json'

/**
 * A library the original OpenPencil build published: variants, a slot, swapped and overridden
 * instances, text runs, every kind of style, aliased variables in two modes, an image, a video,
 * keyframes, a connector, and most layer types. Each layer holds only what differs from `layer`.
 */
function firstRevision() {
  const { graph, manifest } = published.revision
  const nodes = graph.nodes.map(([id, node]) => [id, Object.assign({}, published.layer, node)])
  return v.parse(storedLibraryRevisionSchema, { manifest, graph: { ...graph, nodes } })
}

function goTo(targetId: string): PrototypeInteraction {
  const transition = { style: 'DISSOLVE', duration: 0.3, easing: { easing: 'OUT_CUBIC' } } as const
  return {
    id: 'open',
    trigger: { type: 'ON_CLICK' },
    actions: [{ type: 'NODE', targetId, navigation: 'NAVIGATE', transition }]
  }
}

/** A button whose click opens a card. */
function linkedLibrary() {
  const graph = new SceneGraph()
  const page = graph.getPages()[0].id
  const card = graph.createNode('COMPONENT', page, { name: 'Card', componentKey: 'card' })
  const button = graph.createNode('COMPONENT', page, { name: 'Button', componentKey: 'button' })
  graph.updateNode(button.id, { interactions: [goTo(card.id)] })
  return { graph, page, button }
}

const publish = (graph: SceneGraph) =>
  createLibraryRevision({ libraryId: 'ds', name: 'Design system', graph })

describe('a library the original build published', () => {
  test('passes the integrity check and has the fields added since', async () => {
    const { graph } = await readLibraryRevision(firstRevision())
    for (const node of graph.getAllNodes())
      expect(node).toMatchObject({ interactions: [], annotations: [], scrollBehavior: 'SCROLLS' })
  })

  test('passes it in format 2 too', async () => {
    const stored = firstRevision()
    const manifest = { ...stored.manifest, schemaVersion: 2 as const }
    manifest.revisionId = await libraryRevisionId(manifest)
    expect((await readLibraryRevision({ ...stored, manifest })).manifest.schemaVersion).toBe(2)
  })

  test('still fails it when a layer changed', async () => {
    const stored = firstRevision()
    const [, icon] = stored.graph.nodes.find(([, node]) => node.componentKey === 'icon') ?? []
    if (!icon) throw new Error('Expected the icon')
    icon.scrollBehavior = 'FIXED'
    expect(readLibraryRevision(stored)).rejects.toThrow('content hash mismatch: icon')
  })

  // A field added to a layer changes every asset's hash until `later-fields.ts` lists it.
  test('has every field a new layer is compared by', () => {
    const graph = new SceneGraph()
    const page = graph.getPages()[0].id
    const layers = firstRevision().graph.nodes.map(([, node]) => node)
    const known = [
      ...layers.flatMap((layer) => Object.keys(layer)),
      'componentDependency',
      'children'
    ]
    const types = new Set(layers.map((layer) => layer.type))
    for (const type of [...types, 'SLICE' as const]) {
      const content = canonicalLibraryNode(graph, graph.createNode(type, page))
      expect(difference(Object.keys(content ?? {}), known)).toEqual([])
    }
  })
})

describe('a field added since libraries were first published', () => {
  const { graph } = linkedLibrary()
  const hashes = async (change: (node: SceneNode) => void) => {
    const snapshot = extractLibrarySnapshot(graph)
    for (const node of snapshot.graph.getAllNodes()) change(node)
    return (await describeSnapshotAssets(snapshot)).map((asset) => asset.contentHash)
  }

  test('is the same content missing as at its default', async () => {
    const missing = await hashes((node) => {
      Reflect.deleteProperty(node, 'scrollDirection')
      Reflect.deleteProperty(node, 'overlaySettings')
      Reflect.deleteProperty(node, 'annotations')
    })
    expect(missing).toEqual(await hashes(() => undefined))
  })

  test('is content only where a use of the asset shows it', async () => {
    const before = await hashes(() => undefined)
    const noted = await hashes((node) => {
      node.flowStart = { name: 'Start', description: '' }
      node.styleOrderKey = 'a'
    })
    const scrolled = await hashes((node) => {
      node.scrollDirection = 'VERTICAL'
    })
    expect(noted).toEqual(before)
    expect(scrolled).not.toEqual(before)
  })
})

test('a component linking to another is unchanged until its link changes', async () => {
  const { graph, page, button } = linkedLibrary()
  const revision = await publish(graph)
  expect((await discoverPublishableLibraryChanges(revision, graph)).changes).toEqual([])

  const other = graph.createNode('FRAME', page, { name: 'Other' })
  graph.updateNode(button.id, { interactions: [goTo(other.id)] })
  const { changes } = await discoverPublishableLibraryChanges(revision, graph)
  expect(changes.map((change) => change.asset.name)).toEqual(['Button'])
})

test('a revision from before prototypes can be published from', async () => {
  const { graph } = deserializePublishedRevision(firstRevision())
  expect(extractLibrarySnapshot(graph).graph.nodes.size).toBeGreaterThan(1)
})
