import { describe, expect, test } from 'bun:test'

import { SceneGraph } from '@open-pencil/scene-graph'

import {
  connectionEnds,
  connectionPath,
  connectionTargetAt,
  keyNames,
  pressedKeyCodes,
  sameKeys
} from '#core/prototype'

const box = (x: number, y: number) => ({ x, y, width: 100, height: 50 })

describe('prototype connections', () => {
  test('leave and arrive at the sides that face each other', () => {
    const sides = (a: ReturnType<typeof box>, b: ReturnType<typeof box>) => {
      const { from, to } = connectionEnds(a, b)
      return [from.side, to.side]
    }
    expect(sides(box(0, 0), box(300, 0))).toEqual(['right', 'left'])
    expect(sides(box(300, 0), box(0, 0))).toEqual(['left', 'right'])
    expect(sides(box(0, 0), box(20, 200))).toEqual(['bottom', 'top'])
    expect(sides(box(0, 200), box(20, 0))).toEqual(['top', 'bottom'])
    const { from, to } = connectionEnds(box(0, 0), box(300, 0))
    expect(connectionPath(from, to)).toBe('M100 25 C200 25 200 25 300 25')
    expect(connectionPath(from, { x: 130, y: 25 })).toBe('M100 25 C124 25 130 25 130 25')
  })

  test('go to the screen under the pointer, or within a scrolling screen to a layer', () => {
    const graph = new SceneGraph()
    const page = graph.getPages()[0].id
    const frame = (x: number) => graph.createNode('FRAME', page, { x, width: 100, height: 100 }).id
    const [home, detail] = [frame(0), frame(200)]
    const button = graph.createNode('RECTANGLE', home, { width: 20, height: 20 }).id
    const section = graph.createNode('RECTANGLE', home, { y: 50, width: 100, height: 50 }).id
    const at = (x: number, y: number) => connectionTargetAt(graph, page, button, { x, y })?.id
    expect(at(250, 50)).toBe(detail)
    expect(at(150, 50)).toBeUndefined()
    expect(at(50, 75)).toBeUndefined()
    graph.updateNode(home, { scrollDirection: 'VERTICAL' })
    expect(at(50, 75)).toBe(section)
    expect(at(10, 10)).toBeUndefined()
  })

  test('go from a variant to another of its set', () => {
    const graph = new SceneGraph()
    const page = graph.getPages()[0].id
    const set = graph.createNode('COMPONENT_SET', page, { width: 300, height: 100 }).id
    const variant = (x: number) =>
      graph.createNode('COMPONENT', set, { x, width: 100, height: 100 }).id
    const [a, b] = [variant(0), variant(150)]
    expect(connectionTargetAt(graph, page, a, { x: 200, y: 50 })?.id).toBe(b)
    expect(connectionTargetAt(graph, page, a, { x: 50, y: 50 })).toBeNull()
  })
})

describe('prototype keys', () => {
  test('are named as their caps and compared in any order', () => {
    const none = { ctrlKey: false, altKey: false, shiftKey: false, metaKey: false }
    expect(pressedKeyCodes({ ...none, keyCode: 75, ctrlKey: true })).toEqual([17, 75])
    expect(pressedKeyCodes({ ...none, keyCode: 16, shiftKey: true })).toBeNull()
    expect(keyNames([17, 75, 13, 112])).toEqual(['Ctrl', 'K', 'Enter', 'F1'])
    expect(sameKeys([17, 75], [75, 17])).toBe(true)
    expect(sameKeys([], [])).toBe(false)
  })
})
