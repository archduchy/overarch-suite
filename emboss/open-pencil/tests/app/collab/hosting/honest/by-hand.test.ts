/** What someone gives by hand holds beside variables that somebody else changes meanwhile. */
import { afterEach, expect, test } from 'bun:test'

import { expectDefined } from '@open-pencil/test-support/assert'

import type { EditorStore } from '@/app/editor/session'

import { endBoards, shared } from '#tests/helpers/collab/honest/board'

afterEach(endBoards)

const RED = { r: 1, g: 0, b: 0, a: 1 }
const BLUE = { r: 0, g: 0, b: 1, a: 1 }
const solid = (color: typeof RED) => [{ type: 'SOLID', color, opacity: 1, visible: true }] as const

function kit({ graph, state }: EditorStore) {
  const { id: collection, defaultModeId: mode } = graph.createCollection('Kit')
  const ink = graph.createVariable('Ink', 'COLOR', collection, RED as never).id
  const size = graph.createVariable('Size', 'FLOAT', collection, 40 as never).id
  const layers = ['One', 'Two'].map((name) => {
    const { id } = graph.createNode('RECTANGLE', state.currentPageId, {
      name,
      width: 40,
      fills: [...solid(RED)]
    })
    graph.bindVariable(id, 'fills/0/color', ink)
    graph.bindVariable(id, 'width', size)
    return id
  })
  return { collection, mode, ink, size, layers }
}

const at = (store: EditorStore, id: string) => expectDefined(store.graph.getNode(id), id)

test.each(['guest', 'host'] as const)(
  'a colour given by hand stays while the %s drags the variable the layer had it from',
  async (who) => {
    const { host, guest, made, sound } = await shared(kit)
    const [dragger, editor] = who === 'guest' ? [guest, host] : [host, guest]
    const [layer, other] = made.layers
    for (let step = 1; step <= 60; step++) {
      dragger.updateVariableValue(made.ink, made.mode, { r: 1, g: step / 100, b: 0, a: 1 })
      if (step === 30) {
        editor.unbindVariable(layer, 'fills/0/color')
        editor.updateNodeWithUndo(layer, { fills: [...solid(BLUE)] }, 'Fill')
      }
      await Bun.sleep(8)
    }
    await sound()
    for (const store of [host, guest]) {
      expect(at(store, layer).fills[0].color).toMatchObject(BLUE)
      expect(at(store, other).fills[0].color.g).toBeCloseTo(0.6)
    }
  },
  60_000
)

test('a mode a guest adds reaches the host, and stays when the host adds one', async () => {
  const { host, guest, made, sound } = await shared(kit)
  const dark = expectDefined(guest.addMode(made.collection, 'Dark'), 'mode')
  guest.updateVariableValue(made.size, dark, 77)
  await sound()
  expectDefined(host.addMode(made.collection, 'Print'), 'mode')
  await sound()
  for (const { graph } of [host, guest]) {
    const collection = expectDefined(graph.variableCollections.get(made.collection), 'collection')
    expect(collection.modes.map(({ name }) => name).slice(1)).toEqual(['Dark', 'Print'])
    expect(graph.variables.get(made.size)?.valuesByMode[dark]).toBe(77)
  }
})

test('someone who joins later sees a size given by hand over that of a variable', async () => {
  const { host, guest, made, sound, newcomer } = await shared(kit)
  const [layer, other] = made.layers
  guest.updateNodeWithUndo(layer, { width: 90 }, 'Resize')
  await sound()
  const late = await newcomer()
  for (const store of [host, guest, late])
    expect([at(store, layer).width, at(store, other).width]).toEqual([90, 40])
})
