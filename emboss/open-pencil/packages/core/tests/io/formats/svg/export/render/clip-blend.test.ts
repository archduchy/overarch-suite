import { describe, expect, test } from 'bun:test'

import type { SceneNode } from '@open-pencil/scene-graph'
import { firstPageId, makeSceneGraph } from '@open-pencil/test-support/scene'

import { exportSVGOrThrow, solid } from '../helpers'

const BOX = { width: 60, height: 40, fills: [solid(1, 0, 0, 1, 1)] }

type Add = (type: SceneNode['type'], parent: string, changes: Partial<SceneNode>) => string

/** The SVG body of a frame that clips, with what `fill` puts in it. */
function bodyOf(fill: (add: Add, frame: string) => void): string {
  const graph = makeSceneGraph('Page 1')
  const add: Add = (type, parent, changes) => graph.createNode(type, parent, changes).id
  const frame = add('FRAME', firstPageId(graph), {
    width: 100,
    height: 100,
    fills: [solid(0, 1, 0, 1, 1)],
    clipsContent: true
  })
  fill(add, frame)
  return exportSVGOrThrow(graph, [frame]).replace(/<defs>[\s\S]*<\/defs>/, '')
}

/** The opening tags of the elements around the first one that blends, the outermost first. */
function around(body: string): { outside: string[]; blending: string } {
  const open: string[] = []
  for (const [tag] of body.matchAll(/<[^>]+>/g)) {
    if (tag.includes('mix-blend-mode')) return { outside: open.slice(1), blending: tag }
    if (tag.startsWith('</')) open.pop()
    else if (!tag.endsWith('/>')) open.push(tag)
  }
  throw new Error('Nothing blends.')
}

const APART = /clip-path|mask=|filter=|opacity=/

describe('SVG export of layers that blend inside a frame that clips', () => {
  test('clips the layer itself, so it still blends with the fill of the frame', () => {
    const { outside, blending } = around(
      bodyOf((add, frame) => add('RECTANGLE', frame, { ...BOX, x: 20, blendMode: 'MULTIPLY' }))
    )
    expect(outside.join('')).not.toMatch(APART)
    expect(blending).toMatch(/clip-path="url\(#clip\d+\)"/)
    expect(blending).not.toContain('transform')
  })

  test('keeps the order, with the layers around it in clipped groups of their own', () => {
    const body = bodyOf((add, frame) => {
      add('RECTANGLE', frame, { ...BOX, x: 1 })
      add('RECTANGLE', frame, { ...BOX, x: 2 })
      add('RECTANGLE', frame, { ...BOX, x: 3, blendMode: 'SCREEN', opacity: 0.5 })
      add('RECTANGLE', frame, { ...BOX, x: 4 })
    })
    const order = [...body.matchAll(/clip-path|mix-blend-mode|translate\((\d)/g)]
    expect(order.map(([text, x]) => x ?? text)).toEqual([
      'clip-path',
      '1',
      '2',
      'clip-path',
      'mix-blend-mode',
      '3',
      'clip-path',
      '4'
    ])
    expect(body).toMatch(/<g transform="translate\(3, 0\)" opacity="0.5">/)
  })

  test('reaches through a group and a frame, each outline in its own axes', () => {
    const body = bodyOf((add, frame) => {
      const group = add('GROUP', frame, { width: 90, height: 90, x: 5, y: 5 })
      const inner = add('FRAME', group, {
        width: 50,
        height: 50,
        x: 7,
        fills: [],
        clipsContent: true
      })
      add('RECTANGLE', inner, { ...BOX, x: 9, blendMode: 'MULTIPLY' })
    })
    const { outside, blending } = around(body)
    expect(outside.join('')).not.toMatch(APART)
    const after = body.slice(body.indexOf(blending))
    const steps = [...after.matchAll(/clip-path="url\(#(clip\d+)\)"|transform="([^"]+)"/g)]
    expect(steps.map((step) => step[1] ?? step[2])).toEqual([
      'clip0',
      'translate(5, 5) translate(7, 0)',
      'clip1',
      'translate(9, 0)'
    ])
  })

  test('leaves a see-through group whole, for nothing in it reaches behind it', () => {
    const body = bodyOf((add, frame) => {
      const group = add('GROUP', frame, { width: 90, height: 90, opacity: 0.5 })
      add('RECTANGLE', group, { ...BOX, blendMode: 'MULTIPLY' })
    })
    expect(body.match(/clip-path/g)).toHaveLength(1)
    expect(around(body).outside.join('')).toContain('clip-path')
  })
})
