import { describe, expect, test } from 'bun:test'

import { BUILTIN_IO_FORMATS, IORegistry } from '@open-pencil/core/io'
import { parseFigFile } from '@open-pencil/core/io/formats/fig'
import { SceneGraph } from '@open-pencil/scene-graph'
import { asDouble } from '@open-pencil/test-support/doubles'

import { usePastedNumbers } from '@/app/document/export/roblox/pasted'
import { loadRoblox, type MadeScreen } from '@/app/document/export/roblox/save'
import { screenKey, useKeptNumbers } from '@/app/document/export/roblox/storage'

import { MemoryStorage } from '#tests/helpers/storage'

const roblox = await loadRoblox()

function madeWith(...names: string[]): MadeScreen {
  const pictures = names.map((name) => ({ name }))
  return { roblox, screen: asDouble<MadeScreen['screen']>({ pictures }) }
}

/** What a visit to the step shows, after typing `typed` there. */
function visit(
  graph: SceneGraph,
  nodeId: string,
  made: MadeScreen,
  typed?: string,
  storage?: Storage
) {
  const { pasted, open } = usePastedNumbers(storage)
  open(graph, nodeId, made)
  const shown = pasted.value
  if (typed !== undefined) pasted.value = typed
  return shown
}

describe('the numbers pasted for a screen’s pictures', () => {
  test('are still there in a later visit, beside the names without one', () => {
    const graph = new SceneGraph()
    const made = madeWith('Coin', 'Gem', 'Key')
    expect(visit(graph, 'shop', made, 'Coin 123456789\nGem ')).toBe('Coin \nGem \nKey ')
    expect(visit(graph, 'shop', made)).toBe('Coin 123456789\nGem \nKey ')
    expect(visit(graph, 'shop', made, '')).toBe('Coin 123456789\nGem \nKey ')
    expect(visit(graph, 'shop', made)).toBe('Coin \nGem \nKey ')
  })

  test('are each screen’s and each document’s own', () => {
    const graph = new SceneGraph()
    const made = madeWith('Coin')
    visit(graph, 'shop', made, 'Coin 123456789')
    expect(visit(graph, 'menu', made)).toBe('Coin ')
    expect(visit(new SceneGraph(), 'shop', made)).toBe('Coin ')
    expect(visit(graph, 'shop', made)).toBe('Coin 123456789')
  })

  test('outlast another choice of background, without its names piling up', () => {
    const graph = new SceneGraph()
    const parts = madeWith('Coin', 'Tree', 'Hill')
    const one = madeWith('Coin', 'Background')
    visit(graph, 'shop', parts, 'Coin 123456789\nTree 223456789\nHill ')
    const shown = 'Coin 123456789\nTree 223456789\nBackground '
    expect(visit(graph, 'shop', one, shown)).toBe(shown)
    expect(visit(graph, 'shop', parts)).toBe('Coin 123456789\nTree 223456789\nHill ')
  })

  /** The document as it is after the window was closed and its file or recovery copy opened. */
  async function reopened(graph: SceneGraph): Promise<SceneGraph> {
    const { data } = await new IORegistry(BUILTIN_IO_FORMATS).writeDocument('fig', graph)
    if (typeof data === 'string') throw new Error('A .fig is bytes')
    return parseFigFile(data.slice().buffer)
  }

  test('are still there once the design is opened again', async () => {
    const storage = new MemoryStorage()
    const graph = new SceneGraph()
    const frame = graph.createNode('FRAME', graph.getPages()[0].id, { name: 'Shop' }).id
    const other = graph.createNode('FRAME', graph.getPages()[0].id, { name: 'Shop' }).id
    const made = madeWith('Coin', 'Gem')
    visit(graph, frame, made, 'Coin 123456789\nGem ', storage)
    const again = await reopened(graph)
    expect(again.getNode(frame)?.name).toBe('Shop')
    expect(visit(again, frame, made, undefined, storage)).toBe('Coin 123456789\nGem ')
    expect(visit(again, other, made, undefined, storage)).toBe('Coin \nGem ')
    expect(visit(new SceneGraph(), frame, made, undefined, storage)).toBe('Coin \nGem ')
    // Taken out on purpose, they do not come back.
    visit(again, frame, made, 'Coin \nGem ', storage)
    expect(storage.getItem(storage.key(0) ?? '')).toBe('[]')
  })

  test('stay apart in two files whose document has the same id', () => {
    const [mine, theirs] = ['Shop', 'Menu'].map((name) => {
      const graph = new SceneGraph()
      const { id } = graph.createNode('FRAME', graph.getPages()[0].id, { name })
      return asDouble<SceneGraph>({ rootId: '0:0', getNode: () => graph.getNode(id) })
    })
    expect(screenKey(mine, '1:2')).not.toBe(screenKey(theirs, '1:2'))
  })

  test('say so where they cannot be kept, and stay while the design is open', () => {
    const full = new MemoryStorage()
    full.setItem = () => {
      throw new Error('full')
    }
    for (const storage of [full, undefined]) {
      const graph = new SceneGraph()
      const made = madeWith('Coin')
      const { pasted, passing, open } = usePastedNumbers(storage)
      open(graph, 'shop', made)
      pasted.value = 'Coin '
      expect(passing.value).toBe(false)
      pasted.value = 'Coin 123456789'
      expect(passing.value).toBe(true)
      expect(visit(graph, 'shop', made, undefined, storage)).toBe('Coin 123456789')
    }
  })

  test('are kept for the last hundred screens, and damaged ones are left out', () => {
    const storage = new MemoryStorage()
    const numbers = { text: 'Coin 123456789', missing: [] }
    for (let screen = 0; screen < 101; screen++) useKeptNumbers(storage).keep(`${screen}`, numbers)
    expect(useKeptNumbers(storage).of('0')).toBeNull()
    expect(useKeptNumbers(storage).of('1')).toMatchObject(numbers)
    const key = storage.key(0) ?? ''
    for (const damaged of ['{', '[{"screen":"1"}]', 'null']) {
      storage.setItem(key, damaged)
      expect(useKeptNumbers(storage).of('1')).toBeNull()
      expect(useKeptNumbers(storage).keep('1', numbers)).toBe(true)
      expect(useKeptNumbers(storage).of('1')).toMatchObject(numbers)
    }
  })
})
