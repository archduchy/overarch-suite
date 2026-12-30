import { expect, test } from 'bun:test'

import { drawingAllowance, SceneGraph } from '@open-pencil/scene-graph'
import { markFollowedFrame, type LazyImages } from '@open-pencil/scene-graph/images'

/** Images some of which are made when read, as painted pictures are; none may be here. */
class UnreadImages extends Map<string, Uint8Array> implements LazyImages {
  constructor(readonly stored: Map<string, Uint8Array>) {
    super()
  }
  isLazy = () => true
  share = () => new Map(this.stored)
  prepare = async () => undefined
  override delete = (name: string) => this.stored.delete(name)
  override values(): never {
    throw new Error('A painted picture was packed')
  }
  override [Symbol.iterator](): never {
    throw new Error('A painted picture was packed')
  }
}

test('a limit on drawing reads no painted picture, and still counts and drops still frames', () => {
  const graph = new SceneGraph()
  const frame = (length: number) => {
    const bytes = new Uint8Array(length)
    markFollowedFrame(bytes)
    return bytes
  }
  const stored = new Map([
    ['shown', frame(60)],
    ['unused', frame(30)],
    ['photo', new Uint8Array(500)]
  ])
  graph.images = new UnreadImages(stored)
  graph.createNode('RECTANGLE', graph.getPages()[0].id, {
    fills: [
      {
        type: 'IMAGE',
        imageHash: 'shown',
        imageScaleMode: 'FILL',
        opacity: 1,
        visible: true,
        color: { r: 0, g: 0, b: 0, a: 1 }
      }
    ]
  })
  const allowance = drawingAllowance(graph, 100)
  expect([...stored.keys()]).toEqual(['shown', 'photo'])
  expect(allowance.mayKeep(41)).toBe(false)
  expect(allowance.mayKeep(40)).toBe(true)
})
