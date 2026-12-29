import { afterEach, describe, expect, test } from 'bun:test'

import type { SceneNode } from '@open-pencil/scene-graph'

import { createMoveHarness, type MoveHarness } from './harness'

const harnesses: MoveHarness[] = []

afterEach(() => {
  for (const { editor } of harnesses.splice(0)) editor.dispose()
})

function setup() {
  const harness = createMoveHarness()
  harnesses.push(harness)
  return harness
}

const ROW: Partial<SceneNode> = {
  layoutMode: 'HORIZONTAL',
  itemSpacing: 0,
  primaryAxisSizing: 'FIXED',
  counterAxisSizing: 'FIXED'
}

/** `count` layers of 10 by 10 in a row, laid out. */
function row(count: number) {
  const h = setup()
  const frame = h.node('FRAME', h.page, { width: 2000, height: 100, ...ROW })
  const ids = Array.from(
    { length: count },
    () => h.node('RECTANGLE', frame.id, { width: 10, height: 10 }).id
  )
  h.editor.runLayoutForNode(frame.id)
  return { ...h, frame, ids }
}

/** The layer changes `edit` reports, for each of `count` layers. */
function updatesPerLayer(h: MoveHarness, count: number, edit: () => void) {
  let updates = 0
  const stop = h.editor.onEditorEvent('node:updated', () => {
    updates++
  })
  edit()
  stop()
  return updates / count
}

describe('dropping many layers', () => {
  test('into a row lays it out once, in one undo step', () => {
    const work = [20, 80].map((count) => {
      const h = setup()
      const frame = h.node('FRAME', h.page, { x: 1000, width: 2000, height: 100, ...ROW })
      const first = h.node('RECTANGLE', frame.id)
      h.editor.runLayoutForNode(frame.id)
      const ids = Array.from(
        { length: count },
        (_, index) => h.node('RECTANGLE', h.page, { x: index * 5, y: 300 }).id
      )
      const drop = updatesPerLayer(h, count, () => h.drag(ids, [20, 320], [1100, 50]))
      expect(new Set(h.childIds(frame.id))).toEqual(new Set([first.id, ...ids]))
      const dropped = h.childIds(frame.id)
      const x = ids.map((id) => h.editor.graph.getNode(id)?.x)
      expect(new Set(x).size).toBe(count)

      const undo = updatesPerLayer(h, count, () => h.editor.undoAction())
      expect(h.editor.undo.canUndo).toBe(false)
      expect(h.childIds(frame.id)).toEqual([first.id])
      expect(h.childIds(h.page)).toEqual([frame.id, ...ids])
      h.editor.redoAction()
      expect(h.childIds(frame.id)).toEqual(dropped)
      expect(ids.map((id) => h.editor.graph.getNode(id)?.x)).toEqual(x)
      return { drop, undo }
    })
    expect(work[1].drop).toBeLessThanOrEqual(work[0].drop * 1.1)
    expect(work[1].undo).toBeLessThanOrEqual(work[0].undo * 1.1)
  })

  test('back into their own row lays it out once, in one undo step', () => {
    const work = [20, 80].map((count) => {
      const h = row(count)
      const before = h.childIds(h.frame.id)
      const drop = updatesPerLayer(h, count, () =>
        h.editor.reorderInAutoLayout(h.ids, h.frame.id, 0)
      )
      expect(h.childIds(h.frame.id)).toEqual(before.toReversed())
      h.editor.undoAction()
      expect(h.childIds(h.frame.id)).toEqual(before)
      expect(h.editor.undo.canUndo).toBe(false)
      return drop
    })
    expect(work[1]).toBeLessThanOrEqual(work[0] * 1.1)
  })

  test('a group they leave empty gives its place up before the next one is placed', () => {
    const several = row(3)
    const one = row(3)
    const moved = [several, one].map((h) => {
      const group = h.node('GROUP', h.frame.id, { width: 10, height: 10 })
      h.editor.graph.insertChildAt(group.id, h.frame.id, 0)
      const inside = h.node('RECTANGLE', group.id, { width: 10, height: 10 })
      const loose = h.node('RECTANGLE', h.page, { width: 10, height: 10 })
      return { h, group, ids: [inside.id, loose.id] }
    })
    several.editor.reorderInAutoLayout(moved[0].ids, several.frame.id, 2)
    for (const id of moved[1].ids) one.editor.reorderInAutoLayout(id, one.frame.id, 2)
    const [together, apart] = moved.map(({ h, group, ids }, index) => {
      expect(h.editor.graph.getNode(group.id)).toBeUndefined()
      const names = [...[several, one][index].ids, ...ids]
      return h.childIds([several, one][index].frame.id).map((id) => names.indexOf(id))
    })
    expect(together).toEqual(apart)
  })
})
