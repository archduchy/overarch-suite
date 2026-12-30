import { afterAll, describe, expect, test } from 'bun:test'

import { closeEditors, patternPixels } from '#core-tests/pixels/helpers'

import { expectDefined } from '@open-pencil/test-support/assert'

import { refused, reopenedPixels, rgba, setup, shownPixels, getTool, share } from './helpers'

afterAll(closeEditors)

const line = [
  {
    points: [
      [5, 10],
      [40, 10]
    ]
  }
]

const CALLS: [string, Record<string, unknown>][] = [
  ['paint', { action: 'stroke', color: '#FF0000', size: 6, strokes: line }],
  ['paint', { action: 'stroke', erase: true, size: 8, strokes: line }],
  ['paint', { action: 'stroke', color: '#00FF00', pencil: true, size: 1, strokes: line }],
  ['paint', { action: 'bucket', color: '#0000FF', at: { x: 40, y: 20 }, tolerance: 40 }],
  [
    'paint',
    {
      action: 'gradient',
      from: { x: 0, y: 0 },
      to: { x: 63, y: 47 },
      stops: [
        { at: 0, color: '#000000' },
        { at: 1, color: '#FFFFFF' }
      ]
    }
  ]
]

describe('paint', () => {
  test.each(CALLS)('%s %o changes pixels, and one undo brings them back', async (name, args) => {
    const { editor, call, id, original, hash } = setup()
    const answer = await call(name, { id, ...args })
    expect(answer.changed).toBe(true)
    const painted = rgba(await shownPixels(editor, id))
    expect(painted).not.toEqual(rgba(original))
    expect(rgba(await reopenedPixels(editor, 'Photo'))).toEqual(painted)

    editor.undoAction()
    expect(editor.graph.getNode(id)?.fills.at(0)?.imageHash).toBe(hash)
    expect(rgba(await shownPixels(editor, id))).toEqual(rgba(original))
    editor.redoAction()
    expect(rgba(await shownPixels(editor, id))).toEqual(painted)
  })

  test('a pencil line is exactly one pixel wide', async () => {
    const { editor, call, id, original } = setup()
    await call('paint', {
      id,
      action: 'stroke',
      color: '#00FF00',
      pencil: true,
      size: 1,
      strokes: [
        {
          points: [
            [5, 10],
            [20, 10]
          ]
        }
      ]
    })
    const painted = await shownPixels(editor, id)
    expect(painted.colorAt(12, 10)).toEqual([0, 255, 0, 255])
    expect(painted.colorAt(12, 9)).toEqual(original.colorAt(12, 9))
    expect(painted.colorAt(12, 11)).toEqual(original.colorAt(12, 11))
  })

  test('a painted picture stays painted through the next call, and undo takes one call', async () => {
    const { editor, call, id } = setup()
    await call('paint', { id, action: 'stroke', color: '#FF0000', size: 6, strokes: line })
    const first = rgba(await shownPixels(editor, id))
    await call('paint', {
      id,
      action: 'stroke',
      color: '#0000FF',
      size: 6,
      strokes: [
        {
          points: [
            [10, 40],
            [30, 40]
          ]
        }
      ]
    })
    expect((await shownPixels(editor, id)).colorAt(20, 10)).toEqual([255, 0, 0, 255])
    editor.undoAction()
    expect(rgba(await shownPixels(editor, id))).toEqual(first)
  })

  test('refuses what it cannot or will not do, and changes nothing', async () => {
    const { editor, figma, id, hash } = setup()
    const paint = async (args: Record<string, unknown>) =>
      refused(async () => getTool('paint').execute(figma, { id, ...args }))
    const far = {
      points: [
        [-100_000, 0],
        [100_000, 0]
      ]
    }
    const cases: [Record<string, unknown>, string][] = [
      [{ action: 'stroke', strokes: line }, 'color'],
      [{ action: 'stroke', color: 'blurple', strokes: line }, 'not a color'],
      [{ action: 'stroke', color: '#000', strokes: [{ points: [[1, 1e9]] }] }, 'within'],
      [
        {
          action: 'stroke',
          color: '#000',
          size: 2000,
          strokes: Array.from({ length: 40 }, () => far)
        },
        'too much'
      ],
      [{ action: 'bucket', color: '#000', at: { x: 500, y: 0 } }, 'outside'],
      [{ action: 'gradient', from: { x: 1, y: 1 }, to: { x: 1, y: 1 }, stops: [] }, '']
    ]
    for (const [args, words] of cases) {
      const answer = await paint(args).catch((error: Error) => ({ error: error.message }))
      expect(answer.error).toContain(words)
    }
    for (const bad of [
      { size: Number.NaN },
      { size: 5000 },
      { opacity: Number.POSITIVE_INFINITY }
    ]) {
      expect(() =>
        getTool('paint').execute(figma, { id, action: 'stroke', color: '#000', ...bad })
      ).toThrow('Invalid arguments')
    }
    expect(editor.graph.getNode(id)?.fills.at(0)?.imageHash).toBe(hash)
  })

  test('refuses a shared board and a locked layer', async () => {
    const { editor, figma, id } = setup()
    const args = { id, action: 'stroke', color: '#000', strokes: line }
    const call = async () => getTool('paint').execute(figma, args)
    editor.graph.updateNode(id, { locked: true })
    expect((await refused(call)).error).toContain('locked')
    editor.graph.updateNode(id, { locked: false })
    share(editor)
    expect((await refused(call)).error).toContain('shared')
  })

  test('refuses while a person is painting, then works on the open picture', async () => {
    const { editor, figma, call, id } = setup()
    const session = await editor.pictures.open(id)
    const stroke = session.beginStroke({
      size: 4,
      hardness: 1,
      flow: 1,
      spacing: 0.1,
      opacity: 1,
      color: [255, 255, 255]
    })
    stroke.add([{ x: 3, y: 3, pressure: 1 }])
    const args = { id, action: 'stroke', color: '#FF0000', size: 6, strokes: line }
    const answer = await refused(async () => getTool('paint').execute(figma, args))
    expect(answer.error).toContain('painting')
    stroke.end()
    await call('paint', args)
    expect(session.closed).toBe(false)
    expect(session.colorAt(20, 10)).toEqual([255, 0, 0, 255])
    expect(session.colorAt(3, 3)).toEqual([255, 255, 255, 255])
    editor.undoAction()
    expect(session.colorAt(3, 3)).toEqual([255, 255, 255, 255])
    expect(session.colorAt(20, 10)).toEqual(patternPixels(64, 48).colorAt(20, 10))
  })

  test('paints the picture’s own pixels on a cropped and turned layer', async () => {
    const { editor, call, id, node } = setup(
      64,
      48,
      { width: 100, height: 100, rotation: 30 },
      {
        imageScaleMode: 'CROP',
        imageTransform: { m00: 0.5, m01: 0, m02: 0.25, m10: 0, m11: 0.5, m12: 0.25 }
      }
    )
    await call('paint', {
      id,
      action: 'stroke',
      color: '#FF0000',
      size: 4,
      strokes: [{ points: [[2, 2]] }]
    })
    const painted = await shownPixels(editor, id)
    expect([painted.width, painted.height]).toEqual([64, 48])
    expect(painted.colorAt(2, 2)).toEqual([255, 0, 0, 255])
    const info = await call('edit_picture', { action: 'info', id })
    expect(info.width).toBe(64)
    expect(expectDefined(editor.graph.getNode(id), 'layer').rotation).toBe(node.rotation)
  })
})
