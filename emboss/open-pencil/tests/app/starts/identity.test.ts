import 'fake-indexeddb/auto'
import { afterAll, beforeAll, describe, expect, spyOn, test } from 'bun:test'

import { exportFigFile, populateAllFigPages, readFigFile } from '@open-pencil/core/io/formats/fig'
import type { SceneGraph, SceneNode } from '@open-pencil/scene-graph'
import { colorToFill } from '@open-pencil/scene-graph/color'
import { expectDefined } from '@open-pencil/test-support/assert'

import { saveVersion } from '@/app/document/versions/actions'
import { versionDocumentId } from '@/app/document/versions/identity'
import { getVersionStore } from '@/app/document/versions/store'
import { STARTS } from '@/app/starts/list'
import { closeTab, getActiveTabId } from '@/app/tabs'

import { useAutomationHandlerGlobals } from '#tests/helpers/automation/handlers'
import { openedStart, serveShippedFiles } from '#tests/helpers/starts'

useAutomationHandlerGlobals()

let restoreFetch: (() => void) | undefined
beforeAll(() => {
  restoreFetch = serveShippedFiles()
})
afterAll(() => restoreFetch?.())

type Store = Awaited<ReturnType<typeof openedStart>>

const ITEM = 'Item/Royal crown'
const RED = { r: 1, g: 0, b: 0, a: 1 }
const GREEN = { r: 0, g: 1, b: 0, a: 1 }

async function reopened(graph: SceneGraph): Promise<SceneGraph> {
  const saved = await readFigFile(new File([(await exportFigFile(graph)).slice()], 'saved.fig'))
  populateAllFigPages(saved)
  return saved
}

async function versionNames(store: Store): Promise<string[]> {
  const versions = await getVersionStore().list(await versionDocumentId(store))
  return versions.map((version) => version.name ?? '')
}

function layersIn(graph: SceneGraph, id: string): SceneNode[] {
  return [
    expectDefined(graph.getNode(id)),
    ...graph.getChildren(id).flatMap((child) => layersIn(graph, child.id))
  ]
}

function layerCalled(graph: SceneGraph, id: string, name: string): SceneNode | undefined {
  return layersIn(graph, id).find((layer) => layer.name === name)
}

describe('a document made from a start', () => {
  test('has an id of its own, which an unedited and an edited save keep', async () => {
    for (const { id } of STARTS) {
      const first = await openedStart(id)
      const second = await openedStart(id)
      expect(first.graph.rootId).not.toBe(second.graph.rootId)
      expect(first.graph.getNode(first.graph.rootId)).toBeDefined()
      expect(first.hasUnsavedChanges()).toBe(false)
      expect(first.undo.canUndo).toBe(false)

      expect((await reopened(first.graph)).rootId).toBe(first.graph.rootId)
      second.createShape('RECTANGLE', 0, 0, 40, 40)
      expect((await reopened(second.graph)).rootId).toBe(second.graph.rootId)
    }
  }, 60_000)

  test('starts without the versions of an earlier one, and does not take them along', async () => {
    const first = await openedStart('shop')
    first.createShape('RECTANGLE', 0, 0, 40, 40)
    await saveVersion(first, { name: 'First shop', description: '' })
    const firstId = await versionDocumentId(first)
    expect(await versionNames(first)).toEqual(['First shop'])
    await closeTab(getActiveTabId(), 'discard')

    const second = await openedStart('shop')
    expect(await versionDocumentId(second)).not.toBe(firstId)
    expect(await versionNames(second)).toEqual([])
    const saved = spyOn(second, 'getDocumentFilePath').mockReturnValue('D:/made-up/second.fig')
    expect(await versionNames(second)).toEqual([])
    saved.mockRestore()
    expect((await getVersionStore().list(firstId)).map((version) => version.name)).toEqual([
      'First shop'
    ])
  }, 30_000)

  test('gives its colors and component edits to another made from the same start', async () => {
    const source = await openedStart('shop')
    const { graph } = source
    const picture = expectDefined(
      [...graph.getAllNodes()].find(({ type, name }) => type === 'COMPONENT' && name === ITEM)
    )
    const card = expectDefined(
      layersIn(graph, graph.getPages()[0].id).find(
        ({ id, type }) => type === 'INSTANCE' && layerCalled(graph, id, ITEM)
      )
    )
    const tint = expectDefined(graph.variables.get(picture.boundVariables['fills/0/color']))
    for (const mode of Object.keys(tint.valuesByMode)) {
      source.updateVariableValue(tint.id, mode, GREEN)
    }
    const crown = expectDefined(layerCalled(graph, picture.id, 'Crown'))
    source.updateNodeWithUndo(crown.id, { fills: [colorToFill(RED)], boundVariables: {} }, 'Color')
    source.select([card.id])
    const { snapshot } = await source.prepareCopy()
    const target = await openedStart('shop')

    await target.pasteSnapshot(expectDefined(snapshot))

    const [pasted] = target.state.selectedIds
    for (const each of [target.graph, await reopened(target.graph)]) {
      expect(layerCalled(each, pasted, ITEM)?.fills[0]?.color).toMatchObject(GREEN)
      expect(layerCalled(each, pasted, 'Crown')?.fills[0]?.color).toMatchObject(RED)
    }
  }, 60_000)
})
