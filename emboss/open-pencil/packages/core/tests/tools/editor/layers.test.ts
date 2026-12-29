import { afterEach, describe, expect, test } from 'bun:test'

import { callEditorTool, callUndoable, expectRefused } from '#core-tests/helpers/editor-tools'
import { createEditorWithRenderer, disposeFlattenEditors } from '#core-tests/helpers/flatten'
import { pick } from 'es-toolkit'

import { createEditor, type Editor } from '@open-pencil/core'
import { FigmaAPI, getPageBackgrounds } from '@open-pencil/core/figma-api'
import type { NodeType, SceneNode } from '@open-pencil/scene-graph'
import { BLACK } from '@open-pencil/scene-graph/constants'
import { isRecord } from '@open-pencil/std/records'
import { expectDefined } from '@open-pencil/test-support/assert'

import { updateNode } from '#core/tools/modify/update'
import { getNode } from '#core/tools/read/nodes'

afterEach(disposeFlattenEditors)

function add(editor: Editor, type: NodeType, props: Partial<SceneNode> = {}, parent?: string) {
  return editor.graph.createNode(type, parent ?? editor.state.currentPageId, props).id
}

const layer = (editor: Editor, id: string) => expectDefined(editor.graph.getNode(id), id)

function row(editor: Editor) {
  return [0, 130, 200].map((x, index) =>
    add(editor, 'RECTANGLE', { name: `Box ${index}`, x, y: index * 7, width: 50, height: 40 })
  )
}

describe('edit_page', () => {
  test('renames, moves, and colors a page, then deletes it', async () => {
    const editor = createEditor()
    const second = editor.graph.addPage('Second').id
    const edited = await callUndoable(editor, 'edit_page', {
      page: second,
      name: 'Cover',
      index: 0,
      background: '#FF0000'
    })
    expect(edited).toEqual({ id: second, name: 'Cover', index: 0 })
    const [background] = getPageBackgrounds(layer(editor, second))
    expect(background).toMatchObject({ color: { r: 1, g: 0, b: 0 } })

    await callUndoable(editor, 'edit_page', { page: second, delete: true })
    expect(editor.graph.getPages()).toHaveLength(1)
    await expectRefused(editor, 'edit_page', { delete: true }, /at least one page/)
    await expectRefused(editor, 'edit_page', { background: 'reddish' }, /not a color/)
    await expectRefused(editor, 'edit_page', {}, /Pass name/)
  })
})

describe('align_nodes', () => {
  test('aligns, distributes, spaces, and tidies', async () => {
    const editor = createEditor()
    const ids = row(editor)
    await callUndoable(editor, 'align_nodes', { ids, action: 'top' })
    expect(ids.map((id) => layer(editor, id).y)).toEqual([0, 0, 0])
    await callUndoable(editor, 'align_nodes', { ids, action: 'distribute_horizontal' })
    expect(ids.map((id) => layer(editor, id).x)).toEqual([0, 100, 200])
    await callUndoable(editor, 'align_nodes', { ids, action: 'space', gap: 10 })
    expect(ids.map((id) => layer(editor, id).x)).toEqual([0, 60, 120])
    await callUndoable(editor, 'align_nodes', { ids, action: 'pack_horizontal' })
    expect(ids.map((id) => layer(editor, id).x)).toEqual([0, 50, 100])
    await expectRefused(editor, 'align_nodes', { ids: ids.slice(1), action: 'space' }, /needs gap/)
    await expectRefused(
      editor,
      'align_nodes',
      { ids: ids.slice(1), action: 'distribute_vertical' },
      /three or more/
    )
  })

  test('works on a page that is not on screen, and leaves the one that is', async () => {
    const editor = createEditor()
    const other = editor.graph.addPage('Other').id
    const ids = [5, 90].map((x) => add(editor, 'RECTANGLE', { x, width: 10, height: 10 }, other))
    await callUndoable(editor, 'align_nodes', { ids, action: 'left' }, other)
    expect(ids.map((id) => layer(editor, id).x)).toEqual([5, 5])
    expect(editor.state.currentPageId).not.toBe(other)
  })
})

describe('transform_nodes', () => {
  test('scales with what is inside, flips, and turns', async () => {
    const editor = createEditor()
    const frame = add(editor, 'FRAME', { x: 10, y: 10, width: 100, height: 50 })
    const text = add(editor, 'TEXT', { text: 'Hi', fontSize: 10, x: 5, y: 5 }, frame)
    await callUndoable(editor, 'transform_nodes', { ids: [frame], scale: 2 })
    expect(layer(editor, frame)).toMatchObject({ x: 10, y: 10, width: 200, height: 100 })
    expect(layer(editor, text)).toMatchObject({ x: 10, y: 10, fontSize: 20 })
    await callUndoable(editor, 'transform_nodes', { ids: [frame], rotate_by: 90 })
    // A quarter counterclockwise, which the layer stores clockwise.
    expect(layer(editor, frame).rotation).toBeCloseTo(270)
    await callUndoable(editor, 'transform_nodes', { ids: [frame], flip: 'horizontal' })
    await callUndoable(editor, 'transform_nodes', { ids: [frame], isometric: 'top' })
    await expectRefused(editor, 'transform_nodes', { ids: [frame] }, /Pass scale/)
    const page = editor.state.currentPageId
    await expectRefused(editor, 'transform_nodes', { ids: [page], scale: 2 }, /is a page/)
  })
})

describe('layers an action cannot move', () => {
  function held(editor: Editor) {
    const page = editor.state.currentPageId
    const list = add(editor, 'FRAME', { width: 300, height: 90, layoutMode: 'HORIZONTAL' })
    const items = [30, 40].map((width) => add(editor, 'RECTANGLE', { width, height: 30 }, list))
    editor.runLayoutForNode(list)
    const component = add(editor, 'COMPONENT', { x: 400, width: 90, height: 90 })
    add(editor, 'RECTANGLE', { x: 5, y: 5, width: 20, height: 20 }, component)
    const instance = expectDefined(editor.graph.createInstance(component, page), 'instance')
    return { items, inner: instance.childIds[0] }
  }

  test('are named beside the ones that moved, and a call that moves none fails', async () => {
    const editor = createEditor()
    const { items, inner } = held(editor)
    const locked = add(editor, 'RECTANGLE', { x: 900, width: 10, height: 10, locked: true })
    const free = add(editor, 'RECTANGLE', { x: 700, width: 10, height: 10 })
    await expectRefused(editor, 'align_nodes', { ids: items, action: 'right' }, /auto layout/)
    for (const change of [
      { scale: 2 },
      { flip: 'vertical' },
      { rotate_by: 9 },
      { isometric: 'top' }
    ])
      await expectRefused(editor, 'transform_nodes', { ids: [inner], ...change }, /component/)
    await expectRefused(editor, 'transform_nodes', { ids: [locked], scale: 2 }, /locked/)
    await expectRefused(editor, 'transform_nodes', { ids: [free], scale: 1 }, /Nothing changed/)
    await expectRefused(editor, 'transform_nodes', { ids: [free], rotate_by: 0 }, /Nothing changed/)

    const scaled = await callUndoable(editor, 'transform_nodes', { ids: [free, locked], scale: 2 })
    expect(scaled.stayed).toEqual([{ id: locked, reason: 'it is locked', with: 'scale' }])
    const aligned = await callUndoable(editor, 'align_nodes', {
      ids: [free, locked, items[0]],
      action: 'right'
    })
    expect(aligned.stayed).toContainEqual({ id: items[0], reason: 'its auto layout places it' })
  })

  test('lining up layers that line up already is no failure', async () => {
    const editor = createEditor()
    const ids = [0, 50].map((y) => add(editor, 'RECTANGLE', { x: 5, y, width: 10, height: 10 }))
    const answer = await callEditorTool(editor, 'align_nodes', { ids, action: 'left' })
    expect(answer.stayed).toEqual(ids.map((id) => ({ id, reason: 'it was that way already' })))
  })
})

describe('a layer listed with the one it stands in', () => {
  test('turns, flips, and leans once, with that one', async () => {
    const editor = createEditor()
    const frame = add(editor, 'FRAME', { width: 100, height: 100 })
    const child = add(editor, 'RECTANGLE', { x: 5, y: 5, width: 20, height: 10 }, frame)
    const ids = [child, frame]
    const answer = await callUndoable(editor, 'transform_nodes', {
      ids,
      rotate_by: 30,
      flip: 'horizontal'
    })
    expect(answer.stayed).toBeUndefined()
    expect(layer(editor, child)).toMatchObject({ rotation: 0, flipX: false })
    expect(layer(editor, frame).flipX).toBe(true)
    await callUndoable(editor, 'transform_nodes', { ids, isometric: 'left' })
    expect(layer(editor, child).skew).toBe(0)
    expect(layer(editor, frame).skew).not.toBe(0)
  })
})

describe('a place and turn a tool answers', () => {
  test('is the one get_node reads and update_node takes', async () => {
    const editor = createEditor()
    const figma = new FigmaAPI(editor.graph)
    const box = { x: 40, y: 10, width: 100, height: 50 }
    const parent = add(editor, 'FRAME', { x: 200, y: 100, width: 300, height: 300, rotation: 15 })
    const layers = [
      add(editor, 'RECTANGLE', box),
      add(editor, 'RECTANGLE', { ...box, flipX: true }),
      add(editor, 'RECTANGLE', { ...box, flipY: true, rotation: 20 }, parent)
    ]
    for (const id of layers) {
      const rotationOf = async () =>
        ((await getNode.execute(figma, { id })) as { rotation?: number }).rotation ?? 0
      const before = await rotationOf()
      const { results } = await callUndoable<{
        results: { id: string; x: number; y: number; rotation: number }[]
      }>(editor, 'transform_nodes', { ids: [id], rotate_by: 30 })
      const [{ x, y, rotation }] = results
      expect(rotation).toBeCloseTo(before + 30 > 180 ? before - 330 : before + 30)
      expect(rotation).toBeCloseTo(await rotationOf())

      const turned = structuredClone(layer(editor, id))
      await updateNode.execute(figma, { id, x, y, rotation })
      const written = layer(editor, id)
      expect(written.x).toBeCloseTo(turned.x)
      expect(written.y).toBeCloseTo(turned.y)
      expect(((written.rotation - turned.rotation + 540) % 360) - 180).toBeCloseTo(0)
      expect([written.flipX, written.flipY]).toEqual([turned.flipX, turned.flipY])
    }
  })
})

describe('writing back what get_node reads', () => {
  const box = { x: 40, y: 10, width: 100, height: 50 }
  const cases: Record<string, (editor: Editor) => string> = {
    plain: (editor) => add(editor, 'RECTANGLE', box),
    rotated: (editor) => add(editor, 'RECTANGLE', { ...box, rotation: 30 }),
    mirrored: (editor) => add(editor, 'RECTANGLE', { ...box, flipX: true, rotation: 20 }),
    'upside down': (editor) => add(editor, 'RECTANGLE', { ...box, flipY: true }),
    'in a rotated frame': (editor) => {
      const frame = add(editor, 'FRAME', { x: 200, y: 90, width: 300, height: 300, rotation: 15 })
      return add(editor, 'RECTANGLE', { ...box, rotation: 30 }, frame)
    },
    grouped: (editor) => {
      const ids = [
        add(editor, 'RECTANGLE', { ...box, x: 300, rotation: 30 }),
        add(editor, 'RECTANGLE', { ...box, x: 500 })
      ]
      const group = new FigmaAPI(editor.graph)
      const nodes = ids.map((id) => expectDefined(group.getNodeById(id)))
      group.group(nodes, group.currentPage).rotation = 10
      return ids[0]
    },
    'in auto layout': (editor) => {
      const frame = add(editor, 'FRAME', {
        x: 200,
        width: 400,
        height: 200,
        layoutMode: 'HORIZONTAL',
        itemSpacing: 12,
        paddingLeft: 16,
        paddingTop: 16
      })
      add(editor, 'RECTANGLE', box, frame)
      const second = add(editor, 'RECTANGLE', { ...box, rotation: 90 }, frame)
      editor.runLayoutForNode(frame)
      return second
    }
  }

  test.each(Object.entries(cases))('leaves a layer %s where it is', async (_name, make) => {
    const editor = createEditor()
    const id = make(editor)
    const figma = new FigmaAPI(editor.graph)
    const read = async () =>
      (await getNode.execute(figma, { id })) as Record<'x' | 'y' | 'rotation', number | undefined>
    const places = () =>
      [...editor.graph.nodes.values()].flatMap(({ x, y, width, height, rotation }) => [
        x,
        y,
        width,
        height,
        ((rotation % 360) + 360) % 360
      ])
    const { x, y, rotation = 0 } = await read()
    const before = places()
    await updateNode.execute(figma, { id, x, y, rotation })
    const again = await read()
    expect(again.x).toBeCloseTo(expectDefined(x), 6)
    expect(again.y).toBeCloseTo(expectDefined(y), 6)
    expect(again.rotation ?? 0).toBeCloseTo(rotation, 6)
    const after = places()
    expect(after).toHaveLength(before.length)
    for (const [index, value] of after.entries()) expect(value).toBeCloseTo(before[index], 6)
  })
})

describe('convert_node_type and wrap_nodes', () => {
  test('turns a frame into a section and a group', async () => {
    const editor = createEditor()
    const frame = add(editor, 'FRAME', { width: 100, height: 100 })
    const child = add(editor, 'RECTANGLE', { width: 10, height: 10 }, frame)
    await callUndoable(editor, 'convert_node_type', { id: frame, type: 'GROUP' })
    expect(layer(editor, frame).type).toBe('GROUP')
    await callUndoable(editor, 'convert_node_type', { id: frame, type: 'SECTION' })
    expect(layer(editor, frame).childIds).toEqual([child])
    await expectRefused(editor, 'convert_node_type', { id: child, type: 'FRAME' }, /RECTANGLE/)
  })

  test.each([
    ['frame', 'FRAME'],
    ['auto_layout', 'FRAME'],
    ['section', 'SECTION'],
    ['mask', 'GROUP']
  ])('wraps layers in a %s', async (container, type) => {
    const editor = createEditor()
    const ids = row(editor)
    const { results } = await callUndoable(editor, 'wrap_nodes', { ids, container, name: 'Holder' })
    const [{ id }] = results as { id: string }[]
    expect(layer(editor, id)).toMatchObject({ type, name: 'Holder' })
    expect(layer(editor, id).childIds).toHaveLength(3)
    if (container === 'auto_layout') expect(layer(editor, id).layoutMode).toBe('HORIZONTAL')
    if (container === 'mask') expect(layer(editor, ids[0]).isMask).toBe(true)
  })
})

describe('adjust_path', () => {
  test('outlines strokes, offsets, and simplifies', async () => {
    const { editor } = await createEditorWithRenderer()
    const box = add(editor, 'RECTANGLE', {
      width: 100,
      height: 60,
      strokes: [
        {
          type: 'SOLID',
          color: { r: 1, g: 0, b: 0, a: 1 },
          weight: 4,
          opacity: 1,
          visible: true,
          align: 'CENTER'
        }
      ]
    })
    const grown = await callUndoable(editor, 'adjust_path', {
      ids: [box],
      action: 'offset',
      amount: 5
    })
    const [{ id }] = grown.results as { id: string }[]
    expect(layer(editor, id)).toMatchObject({ type: 'VECTOR', width: 110, height: 70 })
    await expectRefused(
      editor,
      'adjust_path',
      { ids: [id], action: 'offset', amount: -500 },
      /Nothing would be left/
    )
    await callEditorTool(editor, 'adjust_path', { ids: [id], action: 'simplify', amount: 20 })
    const outlined = await callUndoable(editor, 'adjust_path', {
      ids: [id],
      action: 'outline_stroke'
    })
    expect((outlined.results as unknown[]).length).toBeGreaterThan(0)
    await expectRefused(
      editor,
      'adjust_path',
      { ids: [add(editor, 'TEXT', { text: 'x' })], action: 'simplify', amount: 5 },
      /only vectors/
    )
  })

  test('says so when the document was never shown', async () => {
    const editor = createEditor()
    const ids = [add(editor, 'RECTANGLE')]
    await expectRefused(
      editor,
      'adjust_path',
      { ids, action: 'offset', amount: 2 },
      /activate_document/
    )
  })
})

describe('set_properties', () => {
  const PICTURE = {
    type: 'IMAGE',
    color: BLACK,
    opacity: 1,
    visible: true,
    imageHash: 'a'
  } as const

  /** What get_node shows of what set_properties takes. */
  async function shown(editor: Editor, id: string, names: readonly string[]) {
    const node = await getNode.execute(new FigmaAPI(editor.graph), { id, depth: 0 })
    return isRecord(node) ? pick(node, names) : null
  }

  test.each<[string, NodeType, Partial<SceneNode>, Record<string, unknown>]>([
    [
      'a frame',
      'FRAME',
      { layoutMode: 'HORIZONTAL', layoutWrap: 'WRAP', width: 200, height: 100 },
      {
        lock_aspect_ratio: true,
        layout_grids: [
          { pattern: 'COLUMNS', count: 12, gutter: 24, margin: 40 },
          { pattern: 'ROWS', gutter: 8, margin: -4, align: 'CENTER', size: 60, color: '#00FF0080' },
          { pattern: 'GRID', size: 8, hidden: true }
        ],
        export_settings: [
          { format: 'png', scale: 2, suffix: '@2x' },
          { format: 'jpg', width: 640 }
        ],
        miter_limit: 8,
        wrap_spread: true,
        first_on_top: true,
        strokes_take_space: true
      }
    ],
    ['a text', 'TEXT', { text: 'Title' }, { trim_text: true, hanging_lists: true }],
    [
      'a picture',
      'RECTANGLE',
      { fills: [PICTURE] },
      { image_rotation: 90, image_filters: { contrast: 0.5 } }
    ]
  ])(
    'get_node shows what was set on %s, which can be written back',
    async (_l, type, props, set) => {
      const editor = createEditor()
      const id = add(editor, type, props)
      const names = Object.keys(set)
      expect(await shown(editor, id, names)).toEqual({})

      await callUndoable(editor, 'set_properties', { ids: [id], ...set })
      const read = await shown(editor, id, names)
      expect(read).toEqual(set)
      const before = structuredClone(layer(editor, id))
      await callEditorTool(editor, 'set_properties', { ids: [id], ...read })
      expect(layer(editor, id)).toEqual(before)
    }
  )

  test('a row written back as read keeps what get_node does not show of it', async () => {
    const editor = createEditor()
    const kept = { format: 'svg', scale: 1, svgIdAttribute: true } as const
    const id = add(editor, 'FRAME', { exportSettings: [kept] })
    const read = await shown(editor, id, ['export_settings'])
    expect(read).toEqual({ export_settings: [{ format: 'svg' }] })
    await callEditorTool(editor, 'set_properties', {
      ids: [id],
      export_settings: [{ format: 'svg' }, { format: 'pdf' }]
    })
    expect(layer(editor, id).exportSettings).toEqual([kept, { format: 'pdf', scale: 1 }])
  })

  test('refuses aligned guides without a size and a color that is none', async () => {
    const editor = createEditor()
    const ids = [add(editor, 'FRAME')]
    const refuse = (grid: Record<string, unknown>, reason: RegExp) =>
      expectRefused(editor, 'set_properties', { ids, layout_grids: [grid] }, reason)
    await refuse({ pattern: 'ROWS', align: 'MIN' }, /need a size/)
    await refuse({ pattern: 'GRID', color: 'mud' }, /"mud" is not a color/)
  })

  test('sets what other tools leave out, and refuses what has no effect', async () => {
    const editor = createEditor()
    const frame = add(editor, 'FRAME', { width: 200, height: 100, layoutMode: 'HORIZONTAL' })
    await callUndoable(editor, 'set_properties', {
      ids: [frame],
      lock_aspect_ratio: true,
      layout_grids: [{ pattern: 'COLUMNS', count: 12, gutter: 10 }],
      export_settings: [{ format: 'png', scale: 2, suffix: '@2x' }],
      first_on_top: true,
      strokes_take_space: true
    })
    const now = layer(editor, frame)
    expect(now.targetAspectRatio).toEqual({ x: 200, y: 100 })
    expect(now.layoutGrids).toHaveLength(1)
    expect(now.exportSettings).toEqual([{ format: 'png', scale: 2, suffix: '@2x' }])
    expect(now).toMatchObject({ itemReverseZIndex: true, strokesIncludedInLayout: true })

    const text = add(editor, 'TEXT', { text: 'Title' })
    await callUndoable(editor, 'set_properties', { ids: [text], trim_text: true })
    expect(layer(editor, text).leadingTrim).toBe('CAP_HEIGHT')
    await expectRefused(
      editor,
      'set_properties',
      { ids: [text], layout_grids: [] },
      /is for frames/
    )
    await expectRefused(
      editor,
      'set_properties',
      { ids: [frame], image_rotation: 90 },
      /with a picture/
    )
    await expectRefused(editor, 'set_properties', { ids: [frame] }, /at least one/)
  })
})

describe('find_replace_text', () => {
  test('finds, then replaces within a frame only', async () => {
    const editor = createEditor()
    const frame = add(editor, 'FRAME', { width: 200, height: 100 })
    const inside = add(editor, 'TEXT', { text: 'Buy now, buy later' }, frame)
    const outside = add(editor, 'TEXT', { text: 'Buy' })
    const found = await callEditorTool(editor, 'find_replace_text', { find: 'buy' })
    expect(found).toMatchObject({ found: 3 })
    expect(editor.undo.canUndo).toBe(false)
    const args = { find: 'buy', replace: 'get', within: [frame] }
    expect(await callUndoable(editor, 'find_replace_text', args)).toMatchObject({ replaced: 2 })
    expect(layer(editor, inside).text).toBe('Get now, get later')
    expect(layer(editor, outside).text).toBe('Buy')
  })
})

describe('edit_guides', () => {
  test('adds, moves, and removes guides', async () => {
    const editor = createEditor()
    const { guides } = await callUndoable(editor, 'edit_guides', {
      add: [
        { axis: 'x', position: 40 },
        { axis: 'y', position: 8 }
      ]
    })
    const [first, second] = guides as { id: string }[]
    const next = await callUndoable(editor, 'edit_guides', {
      move: [{ id: first.id, position: 64 }],
      remove: [second.id]
    })
    expect(next.guides).toEqual([{ id: first.id, axis: 'x', position: 64 }])
    const box = add(editor, 'RECTANGLE')
    await expectRefused(
      editor,
      'edit_guides',
      { on: box, add: [{ axis: 'x', position: 1 }] },
      /takes no guides/
    )
  })
})
