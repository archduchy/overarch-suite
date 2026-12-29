import { describe, expect, test } from 'bun:test'

import { SceneGraph, type SceneNode } from '@open-pencil/scene-graph'
import { SOLID_FILL } from '@open-pencil/test-support/scene'

/** A page of 100px boxes at the origin, unless told otherwise, each named by what it is. */
function page() {
  const graph = new SceneGraph()
  const pageId = graph.getPages()[0].id
  const add = (
    type: SceneNode['type'],
    name: string,
    parentId = pageId,
    changes: Partial<SceneNode> = {}
  ) =>
    graph.createNode(type, parentId, {
      name,
      x: 0,
      y: 0,
      width: 100,
      height: 100,
      fills: type === 'RECTANGLE' ? [SOLID_FILL] : [],
      ...changes
    })
  const at = (x: number, y: number, limit?: number) =>
    graph.layersAt(x, y, pageId, { limit }).map((layer) => layer.name)
  return { add, at }
}

describe('layersAt', () => {
  test('lists what is stacked under the point, the top one first, containers after their layers', () => {
    const { add, at } = page()
    add('RECTANGLE', 'bottom')
    const frame = add('FRAME', 'frame')
    const group = add('GROUP', 'group', frame.id)
    add('RECTANGLE', 'inner', group.id)
    add('RECTANGLE', 'top')
    add('RECTANGLE', 'elsewhere', undefined, { x: 300 })
    expect(at(50, 50)).toEqual(['top', 'inner', 'group', 'frame', 'bottom'])
    expect(at(500, 500)).toEqual([])
  })

  test('takes locked layers and what is in them, and leaves hidden ones out', () => {
    const { add, at } = page()
    const locked = add('FRAME', 'locked', undefined, { locked: true })
    add('RECTANGLE', 'inside', locked.id)
    const hidden = add('FRAME', 'hidden', undefined, { visible: false })
    add('RECTANGLE', 'in hidden', hidden.id)
    expect(at(50, 50)).toEqual(['inside', 'locked'])
  })

  test('takes an empty frame, but a group only where a layer in it is', () => {
    const { add, at } = page()
    add('FRAME', 'frame')
    const group = add('GROUP', 'group')
    add('RECTANGLE', 'left', group.id, { width: 20 })
    add('RECTANGLE', 'right', group.id, { x: 80, width: 20 })
    expect(at(50, 50)).toEqual(['frame'])
    expect(at(10, 50)).toEqual(['left', 'group', 'frame'])
  })

  test('leaves out what a frame clips or a mask cuts away', () => {
    const { add, at } = page()
    const clipping = add('FRAME', 'clipping', undefined, { width: 40, clipsContent: true })
    add('RECTANGLE', 'clipped', clipping.id)
    const masking = add('FRAME', 'masking')
    add('RECTANGLE', 'mask', masking.id, { width: 40, isMask: true })
    add('RECTANGLE', 'masked', masking.id)
    expect(at(20, 50)).toEqual(['masked', 'mask', 'masking', 'clipped', 'clipping'])
    expect(at(70, 50)).toEqual(['masking'])
  })

  test('stops at the limit', () => {
    const { add, at } = page()
    for (let i = 0; i < 30; i++) add('RECTANGLE', `layer ${i}`)
    expect(at(50, 50, 20)).toHaveLength(20)
    expect(at(50, 50, 2)).toEqual(['layer 29', 'layer 28'])
  })
})
