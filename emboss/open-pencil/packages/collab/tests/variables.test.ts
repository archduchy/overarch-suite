import { expect, test } from 'bun:test'

import { bindAfterChanges, bindVariableSync, type CollabEditor } from '#collab/index'
import * as Y from 'yjs'

import { SceneGraph } from '@open-pencil/scene-graph'
import { expectDefined } from '@open-pencil/test-support/assert'

function sharedTheme(refreshVariables: CollabEditor['refreshVariables'] = () => undefined) {
  const graph = new SceneGraph()
  const theme = graph.createCollection('Theme')
  const brand = graph.createVariable('Brand', 'FLOAT', theme.id, 1)
  const accent = graph.createVariable('Accent', 'FLOAT', theme.id, 2)
  const editor: CollabEditor = {
    graph,
    isReadOnly: () => false,
    onEditorEvent: () => () => undefined,
    requestRender: () => undefined,
    refreshVariables,
    layOutPeerChanges: () => undefined,
    syncPeerComponents: () => undefined,
    refreshDocumentSettings: () => undefined
  }
  const ydoc = new Y.Doc()
  const yvariables = ydoc.getMap<Y.Map<unknown>>('variables')
  const ycollections = ydoc.getMap<Y.Map<unknown>>('collections')
  const afterChanges = bindAfterChanges({ editor, ydoc, keepsRoom: false })
  const sync = bindVariableSync({ editor, ydoc, yvariables, ycollections, afterChanges })
  sync.share()
  return { graph, theme, brand, accent, ydoc, sync }
}

function peerOf(room: Y.Doc) {
  const peer = new Y.Doc()
  Y.applyUpdate(peer, Y.encodeStateAsUpdate(room))
  return {
    yvariables: peer.getMap<Y.Map<unknown>>('variables'),
    ycollections: peer.getMap<Y.Map<unknown>>('collections'),
    sendTo: (target: Y.Doc) =>
      Y.applyUpdate(target, Y.encodeStateAsUpdate(peer, Y.encodeStateVector(target)))
  }
}

test('a malformed room record marked deleted leaves its variable in the collection', () => {
  const { graph, theme, brand, accent, ydoc } = sharedTheme()
  const peer = peerOf(ydoc)

  const record = expectDefined(peer.yvariables.get(accent.id), 'accent record')
  record.set('name', 42)
  record.set('deleted', true)
  expectDefined(peer.ycollections.get(theme.id), 'theme record').set('name', 'Palette')
  peer.sendTo(ydoc)

  expect(graph.variableCollections.get(theme.id)?.variableIds).toEqual([brand.id, accent.id])
})

test('a malformed room record keeps a variable this peer deleted out of the collection', () => {
  const { graph, theme, brand, accent, ydoc, sync } = sharedTheme()
  graph.deleteVariable(accent.id)
  sync.share()
  const peer = peerOf(ydoc)

  expectDefined(peer.yvariables.get(accent.id), 'accent record').set('name', 42)
  expectDefined(peer.ycollections.get(theme.id), 'theme record').set('variableIds', [
    brand.id,
    accent.id
  ])
  peer.sendTo(ydoc)

  expect(graph.variableCollections.get(theme.id)?.variableIds).toEqual([brand.id])
})

test.each([
  [1, 2],
  [2, 1]
])(
  'layers are laid out by their variables once all of a change is in, by devices %d and %d',
  (forLayers, forVariables) => {
    const seen: string[] = []
    const room = new Y.Doc()
    const { brand, ydoc } = sharedTheme(() => {
      seen.push('variables')
    })
    // Which device wrote what decides the order in which a room's records are heard of.
    ydoc.getMap('nodes').observeDeep(() => {
      seen.push('layers')
    })
    Y.applyUpdate(room, Y.encodeStateAsUpdate(ydoc))
    room.clientID = forLayers
    room.getMap('nodes').set('layer', new Y.Map([['text', 'old']]))
    room.clientID = forVariables
    expectDefined(room.getMap<Y.Map<unknown>>('variables').get(brand.id), 'brand').set(
      'name',
      'New'
    )
    Y.applyUpdate(ydoc, Y.encodeStateAsUpdate(room))

    expect(seen).toEqual(['layers', 'variables'])
  }
)

test('a variable that leaves the room leaves the list of its collection here too', () => {
  const { graph, theme, brand, accent, ydoc } = sharedTheme()
  const peer = peerOf(ydoc)

  // Undoing how a variable was made takes its record out, and need not touch the collection.
  peer.yvariables.delete(accent.id)
  peer.sendTo(ydoc)

  expect(graph.variables.has(accent.id)).toBe(false)
  expect(graph.variableCollections.get(theme.id)?.variableIds).toEqual([brand.id])
})

test('a variable that comes back is listed where the room has it, whoever saw it go', () => {
  const { graph, theme, brand, accent, ydoc } = sharedTheme()
  const peer = peerOf(ydoc)
  const record = expectDefined(peer.yvariables.get(brand.id), 'brand record')

  record.set('deleted', true)
  peer.sendTo(ydoc)
  expect(graph.variableCollections.get(theme.id)?.variableIds).toEqual([accent.id])

  record.set('deleted', false)
  peer.sendTo(ydoc)
  expect(graph.variableCollections.get(theme.id)?.variableIds).toEqual([brand.id, accent.id])
})
