import { describe, expect, test } from 'bun:test'

import { contrastRatio } from '@open-pencil/scene-graph/color'

import { makeButton } from '@/app/shell/commands/ask/edits/button'

import {
  createEditorStore,
  layer,
  nodeOf,
  ONE_STEP,
  steps,
  type EditorStore
} from '#tests/helpers/ask/document'

const WORDS = { step: 'Make this a button', name: 'Button', text: 'Button' }
const button = (store: EditorStore) => () => makeButton(store, WORDS)
const picked = (store: EditorStore) => nodeOf(store, [...store.state.selectedIds][0])
const paint = (r: number, g: number, b: number) => ({
  type: 'SOLID' as const,
  color: { r, g, b, a: 1 },
  opacity: 1,
  visible: true
})

describe('Make this a button', () => {
  test('puts a box around a text that stays where it was, as one step', () => {
    const store = createEditorStore()
    const text = layer(store, {
      type: 'TEXT',
      text: 'Buy',
      x: 300,
      y: 200,
      fills: [paint(0, 0, 0)]
    })
    store.select([text])
    expect(steps(store, button(store))).toEqual(ONE_STEP)
    const made = nodeOf(store, nodeOf(store, text).parentId ?? '')
    expect(made).toMatchObject({
      type: 'FRAME',
      name: 'Button',
      cornerRadius: 8,
      primaryAxisSizing: 'HUG',
      x: 280,
      y: 190,
      width: 140,
      height: 60
    })
    const [fill] = made.fills
    expect(
      fill.type === 'SOLID' && contrastRatio({ r: 0, g: 0, b: 0 }, fill.color)
    ).toBeGreaterThan(4.5)
  })

  test('turns a rectangle with its text into the button, keeping its look and size', () => {
    const store = createEditorStore()
    const box = layer(store, { x: 50, y: 60, width: 200, height: 80, fills: [paint(1, 0, 0)] })
    const text = layer(store, { type: 'TEXT', text: 'Buy', x: 120, y: 90, width: 60, height: 20 })
    store.select([box, text])
    expect(steps(store, button(store))).toEqual(ONE_STEP)
    expect(nodeOf(store, text).parentId).toBe(box)
    expect(nodeOf(store, box)).toMatchObject({
      type: 'FRAME',
      name: 'Button',
      x: 50,
      y: 60,
      width: 200,
      height: 80,
      fills: [paint(1, 0, 0)]
    })
  })

  test('gives an empty rectangle a word that reads on its colour', () => {
    const store = createEditorStore()
    const box = layer(store, { width: 200, height: 80, fills: [paint(1, 1, 1)] })
    store.select([box])
    expect(steps(store, button(store))).toEqual(ONE_STEP)
    const [word] = store.graph.getChildren(box)
    expect(word).toMatchObject({ type: 'TEXT', text: 'Button' })
    const [fill] = word.fills
    expect(
      fill.type === 'SOLID' && contrastRatio(fill.color, { r: 1, g: 1, b: 1 })
    ).toBeGreaterThan(4.5)
  })

  test('makes a new one when nothing is picked', () => {
    const store = createEditorStore()
    expect(steps(store, button(store))).toEqual(ONE_STEP)
    const [made] = store.graph.getChildren(store.state.currentPageId)
    expect(made).toMatchObject({ type: 'FRAME', name: 'Button' })
    expect(store.graph.getChildren(made.id).map(({ text }) => text)).toEqual(['Button'])
  })

  test('says so when it is one already', () => {
    const store = createEditorStore()
    makeButton(store, WORDS)
    expect(picked(store).name).toBe('Button')
    expect(makeButton(store, WORDS)).toBe('already')
  })

  test('works on a layer of an auto layout, in its place', () => {
    const store = createEditorStore()
    const row = layer(store, { type: 'FRAME', width: 400, height: 100, layoutMode: 'HORIZONTAL' })
    const [first, second] = [
      layer(store, { type: 'TEXT', text: 'One', parent: row }),
      layer(store, { type: 'TEXT', text: 'Two', parent: row })
    ]
    store.runLayoutForNode(row)
    store.select([first])
    expect(steps(store, button(store))).toEqual(ONE_STEP)
    expect(nodeOf(store, row).childIds).toEqual([nodeOf(store, first).parentId ?? '', second])
  })

  test('does not gather layers from different frames', () => {
    const store = createEditorStore()
    const frame = layer(store, { type: 'FRAME' })
    store.select([layer(store, {}), layer(store, { parent: frame })])
    expect(makeButton(store, WORDS)).toBe('apart')
  })
})
