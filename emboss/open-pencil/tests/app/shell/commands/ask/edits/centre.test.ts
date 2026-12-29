import { describe, expect, test } from 'bun:test'

import { getAxisAlignedBoundsInParent } from '@open-pencil/scene-graph/coordinate'

import { centreOnPage } from '@/app/shell/commands/ask/edits/centre'

import {
  createEditorStore,
  layer,
  middleOf,
  nodeOf,
  ONE_STEP,
  steps
} from '#tests/helpers/ask/document'

const centre = (store: ReturnType<typeof createEditorStore>) => () => centreOnPage(store, 'Centre')

describe('Centre it on the page', () => {
  test('puts a layer in the middle of its frame, as one step', () => {
    const store = createEditorStore()
    const frame = layer(store, { type: 'FRAME', x: 500, y: 100, width: 400, height: 300 })
    const id = layer(store, { parent: frame })
    store.select([id])
    expect(steps(store, centre(store))).toEqual(ONE_STEP)
    expect(middleOf(store, id)).toEqual({ x: 700, y: 250 })
    expect(centre(store)()).toBe('already')
  })

  test('moves several layers together', () => {
    const store = createEditorStore()
    const frame = layer(store, { type: 'FRAME', width: 400, height: 300 })
    const [a, b] = [layer(store, { parent: frame }), layer(store, { parent: frame, x: 120, y: 60 })]
    store.select([a, b])
    expect(steps(store, centre(store))).toEqual(ONE_STEP)
    expect([nodeOf(store, a), nodeOf(store, b)].map(({ x, y }) => [x, y])).toEqual([
      [90, 100],
      [210, 160]
    ])
  })

  test('looks past a group, and past one that is turned', () => {
    const store = createEditorStore()
    const frame = layer(store, { type: 'FRAME', width: 400, height: 300 })
    const group = layer(store, { type: 'GROUP', parent: frame, x: 20, y: 30, rotation: 90 })
    const id = layer(store, { parent: group, width: 40, height: 40 })
    layer(store, { parent: group, width: 100, height: 40 })
    store.select([id])
    expect(steps(store, centre(store)).undone).toBe(true)
    const box = getAxisAlignedBoundsInParent([nodeOf(store, id)], frame, store.graph)
    expect(Math.abs(box.x + box.width / 2 - 200)).toBeLessThan(1)
    expect(Math.abs(box.y + box.height / 2 - 150)).toBeLessThan(1)
  })

  test('puts a layer of the page in the middle of what is on screen', () => {
    const store = createEditorStore()
    const id = layer(store, { x: 5000 })
    store.select([id])
    expect(steps(store, centre(store))).toEqual(ONE_STEP)
    expect(middleOf(store, id)).toEqual({ x: 400, y: 300 })
  })

  test('lets an auto layout centre what is alone in it', () => {
    const store = createEditorStore()
    const row = layer(store, { type: 'FRAME', width: 400, height: 300, layoutMode: 'HORIZONTAL' })
    const id = layer(store, { parent: row })
    store.select([id])
    expect(steps(store, centre(store))).toEqual(ONE_STEP)
    expect(middleOf(store, id)).toEqual({ x: 200, y: 150 })
    expect(centre(store)()).toBe('already')
  })

  test('moves only the picked layer of an auto layout, not its neighbours', () => {
    const store = createEditorStore()
    const row = layer(store, { type: 'FRAME', width: 400, height: 300, layoutMode: 'HORIZONTAL' })
    const [id, beside] = [layer(store, { parent: row }), layer(store, { parent: row })]
    store.runLayoutForNode(row)
    store.select([id])
    expect(steps(store, centre(store))).toEqual(ONE_STEP)
    expect(middleOf(store, id).y).toBe(150)
    expect(nodeOf(store, beside).y).toBe(0)
  })
})
