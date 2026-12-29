import { describe, expect, test } from 'bun:test'

import { createEditor } from '@open-pencil/core'
import type { Fill, SceneNode } from '@open-pencil/scene-graph'
import { getSharedStyles } from '@open-pencil/scene-graph/shared-styles'
import { expectDefined } from '@open-pencil/test-support/assert'
import { firstPageId } from '@open-pencil/test-support/scene'

function solid(r: number, g: number, b: number): Fill {
  return { type: 'SOLID', color: { r, g, b, a: 1 }, opacity: 1, visible: true }
}
const red = solid(1, 0, 0)
const blue = solid(0, 0, 1)

function setup() {
  const editor = createEditor()
  const page = editor.state.currentPageId
  const layer = (type: SceneNode['type'], fields: Partial<SceneNode> = {}, parent = page) =>
    editor.graph.createNode(type, parent, fields)
  const read = (id: string) => expectDefined(editor.graph.getNode(id))
  const style = (id: string) => {
    for (const type of ['FILL', 'TEXT', 'EFFECT', 'GRID'] as const) {
      const found = editor.graph.getSharedStyleNode(id, type)
      if (found) return found
    }
    throw new Error(`No style ${id}`)
  }
  const names = () => getSharedStyles(editor.graph, 'fill').map(({ name }) => name)
  return { editor, layer, read, style, names }
}

describe('making styles', () => {
  test('a style made from a layer takes its look and is used by the selection in one step', () => {
    const { editor, layer, read, style } = setup()
    const first = layer('RECTANGLE', { fills: [red] })
    const second = layer('ELLIPSE', { fills: [blue] })
    const id = expectDefined(
      editor.createStyle({
        kind: 'fill',
        name: ' Brand / Primary ',
        fromNodeId: first.id,
        applyTo: [first.id, second.id]
      })
    )
    expect(style(id).name).toBe('Brand/Primary')
    expect(read(second.id)).toMatchObject({ fills: [red], fillStyleId: id })
    expect(read(first.id).fillStyleId).toBe(id)

    editor.undoAction()
    expect(getSharedStyles(editor.graph, 'fill')).toEqual([])
    expect(read(second.id)).toMatchObject({ fills: [blue], fillStyleId: null })
    editor.redoAction()
    expect(read(second.id)).toMatchObject({ fills: [red], fillStyleId: id })
  })

  test('a stroke gives a color style its paints only, and keeps its own line', () => {
    const { editor, layer, read, style } = setup()
    const line = layer('RECTANGLE', {
      fills: [],
      strokes: [{ ...red, weight: 6, align: 'INSIDE' }]
    })
    const id = expectDefined(
      editor.createStyle({
        kind: 'stroke',
        name: 'Line',
        fromNodeId: line.id,
        applyTo: [line.id]
      })
    )
    expect(style(id).fills).toEqual([red])
    editor.updateStyle(id, { fills: [blue] })
    expect(read(line.id).strokes[0]).toMatchObject({ color: blue.color, weight: 6 })
    expect(read(line.id).strokeStyleId).toBe(id)
  })

  test('blank styles of every kind start with something to edit, and an empty name makes none', () => {
    const { editor, style } = setup()
    const made = (['fill', 'text', 'effect', 'grid'] as const).map((kind) =>
      style(expectDefined(editor.createStyle({ kind, name: kind })))
    )
    expect(made.map((node) => node.sharedStyleType)).toEqual(['FILL', 'TEXT', 'EFFECT', 'GRID'])
    expect(made[0].fills).toHaveLength(1)
    expect(made[1].fontSize).toBe(12)
    expect(made[2].effects).toHaveLength(1)
    expect(made[3].layoutGrids).toHaveLength(1)
    expect(editor.createStyle({ kind: 'fill', name: ' / ' })).toBeNull()
  })

  test('a style keeps the variable its layer followed', () => {
    const { editor, layer, read, style } = setup()
    editor.addCollection({
      id: 'c',
      name: 'Colors',
      modes: [{ modeId: 'm', name: 'Mode 1' }],
      defaultModeId: 'm',
      variableIds: []
    })
    editor.addVariable({
      id: 'v',
      name: 'accent',
      type: 'COLOR',
      collectionId: 'c',
      valuesByMode: { m: blue.color },
      description: '',
      hiddenFromPublishing: false
    })
    const source = layer('RECTANGLE', { fills: [red] })
    const other = layer('RECTANGLE', { fills: [red] })
    editor.bindVariable(source.id, 'fills/0/color', 'v')
    const id = expectDefined(
      editor.createStyle({ kind: 'fill', name: 'Accent', fromNodeId: source.id })
    )
    editor.applyStyle('fill', [other.id], id)
    expect(style(id).boundVariables).toEqual({ 'fills/0/color': 'v' })
    expect(read(other.id).boundVariables).toEqual({ 'fills/0/color': 'v' })
  })
})

describe('editing styles', () => {
  test('a new value reaches layers, instances, and text ranges, and undoes in one step', () => {
    const { editor, layer, read } = setup()
    const component = layer('COMPONENT', { width: 100, height: 100 })
    const inside = layer('RECTANGLE', { fills: [red] }, component.id)
    const text = layer('TEXT', { text: 'Hello there', fills: [red] })
    const id = expectDefined(
      editor.createStyle({
        kind: 'fill',
        name: 'Primary',
        fromNodeId: inside.id,
        applyTo: [inside.id]
      })
    )
    editor.graph.updateNode(text.id, {
      styleRuns: [{ start: 0, length: 5, style: { fills: [red], fillStyleId: id } }]
    })
    const instance = expectDefined(
      editor.graph.createInstance(component.id, firstPageId(editor.graph))
    )
    const [copy] = editor.graph.getChildren(instance.id)

    editor.updateStyle(id, { fills: [blue] })
    expect(read(inside.id)).toMatchObject({ fills: [blue], fillStyleId: id })
    expect(read(copy.id)).toMatchObject({ fills: [blue], fillStyleId: id })
    expect(read(text.id).styleRuns[0].style).toMatchObject({ fills: [blue], fillStyleId: id })
    expect(read(text.id).fills).toEqual([red])

    editor.undoAction()
    for (const node of [inside, copy]) expect(read(node.id).fills).toEqual([red])
    expect(read(text.id).styleRuns[0].style.fills).toEqual([red])
  })

  test('a larger text style lays out the auto layout its text sits in', () => {
    const { editor, layer, read } = setup()
    const text = layer('TEXT', { text: 'Title', fontSize: 12, textAutoResize: 'WIDTH_AND_HEIGHT' })
    const id = expectDefined(
      editor.createStyle({ kind: 'text', name: 'Title', fromNodeId: text.id, applyTo: [text.id] })
    )
    const before = read(text.id).height
    editor.updateStyle(id, { fontSize: 48 })
    expect(read(text.id)).toMatchObject({ fontSize: 48, textStyleId: id })
    expect(read(text.id).height).toBeGreaterThan(before)
  })

  test('renames styles and folders, and edits the description', () => {
    const { editor, style, names } = setup()
    const make = (name: string) => expectDefined(editor.createStyle({ kind: 'fill', name }))
    const id = make('Brand/Primary')
    make('Brand/Dark/Primary')
    make('Branding')
    editor.setStyleDescription(id, 'Buttons')
    expect(style(id).symbolDescription).toBe('Buttons')
    editor.renameStyleFolder('FILL', 'Brand', 'Acme')
    expect(names()).toEqual(['Acme/Primary', 'Acme/Dark/Primary', 'Branding'])
    editor.undoAction()
    expect(names()).toEqual(['Brand/Primary', 'Brand/Dark/Primary', 'Branding'])
    editor.renameStyle(id, 'Accent')
    expect(names()[0]).toBe('Accent')
  })

  test('deleting leaves the look on what used it, in instances too', () => {
    const { editor, layer, read, names } = setup()
    const component = layer('COMPONENT', { width: 100, height: 100 })
    const inside = layer('RECTANGLE', { fills: [red] }, component.id)
    const id = expectDefined(
      editor.createStyle({ kind: 'fill', name: 'A', fromNodeId: inside.id, applyTo: [inside.id] })
    )
    const instance = expectDefined(
      editor.graph.createInstance(component.id, firstPageId(editor.graph))
    )
    const [copy] = editor.graph.getChildren(instance.id)
    editor.deleteStyles([id])
    expect(names()).toEqual([])
    for (const node of [inside, copy])
      expect(read(node.id)).toMatchObject({ fills: [red], fillStyleId: null })
    editor.undoAction()
    expect(names()).toEqual(['A'])
    expect(read(copy.id).fillStyleId).toBe(id)
  })

  test('copies a style after itself and reorders, joining the folder it is dropped in', () => {
    const { editor, names, style } = setup()
    const make = (name: string) => expectDefined(editor.createStyle({ kind: 'fill', name }))
    const a = make('A')
    const b = make('Folder/B')
    make('C')
    const copy = expectDefined(editor.duplicateStyle(a, 'A copy'))
    expect(copy).not.toBe(a)
    expect(names()).toEqual(['A', 'A copy', 'Folder/B', 'C'])
    editor.moveStyle(a, b, 'after')
    expect(names()).toEqual(['A copy', 'Folder/B', 'Folder/A', 'C'])
    expect(style(a).name).toBe('Folder/A')
    editor.undoAction()
    expect(names()).toEqual(['A', 'A copy', 'Folder/B', 'C'])
  })

  test('applies only where a style fits, and a detached layer keeps its look', () => {
    const { editor, layer, read } = setup()
    const text = layer('TEXT', {
      text: 'Hi you',
      styleRuns: [{ start: 0, length: 2, style: { fontSize: 40 } }]
    })
    const box = layer('RECTANGLE')
    const id = expectDefined(editor.createStyle({ kind: 'text', name: 'Body' }))
    editor.applyStyle('text', [text.id, box.id], id)
    expect(read(text.id)).toMatchObject({ textStyleId: id, fontSize: 12 })
    expect(read(text.id).styleRuns.some((run) => run.style.fontSize === 40)).toBe(false)
    expect(read(box.id).textStyleId).toBeNull()
    editor.detachStyle('text', [text.id])
    expect(read(text.id)).toMatchObject({ textStyleId: null, fontSize: 12 })
  })

  test('a library style is not the document’s to change', () => {
    const { editor, style } = setup()
    const id = expectDefined(editor.createStyle({ kind: 'fill', name: 'A' }))
    style(id).source.fig.rawNodeFields = { key: 'abc' }
    expect(() => editor.updateStyle(id, { fills: [blue] })).toThrow('belongs to a library')
    expect(() => editor.deleteStyles([id])).toThrow('belongs to a library')
  })
})
