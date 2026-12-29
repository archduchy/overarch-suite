import { afterEach, beforeEach, expect, test } from 'bun:test'

import type { SceneNode } from '@open-pencil/scene-graph'

import { tryStartResize } from '#vue/shared/input/resize/start'
import { tryStartScale } from '#vue/shared/input/scale'
import { turnsByHandles } from '#vue/shared/input/turns'

import { createMoveHarness, type MoveHarness } from './move/harness'

let harness: MoveHarness
let inner: SceneNode
let instance: SceneNode

beforeEach(() => {
  harness = createMoveHarness()
  const { editor, page, node } = harness
  const component = node('COMPONENT', page, { width: 100, height: 100 })
  node('RECTANGLE', component.id, { x: 10, y: 10 })
  const created = editor.graph.createInstance(component.id, page, { x: 200, y: 0 })
  if (!created) throw new Error('Expected an instance')
  instance = created
  inner = editor.graph.getChildren(created.id)[0]
})

afterEach(() => harness.editor.dispose())

function box(id: string) {
  const { x, y, width, height, rotation } = harness.editor.graph.getNode(id) ?? {}
  return { x, y, width, height, rotation }
}

test('a layer an instance shows of its component does not drag', () => {
  harness.drag([inner.id], [220, 20], [320, 120])
  expect(box(inner.id)).toEqual({ x: 10, y: 10, width: 40, height: 40, rotation: 0 })
  expect(harness.parentOf(inner.id)).toBe(instance.id)
})

test('its corners neither resize, scale, nor turn it', () => {
  const { editor } = harness
  editor.select([inner.id])
  expect(tryStartResize(250, 50, editor)).toBeNull()
  expect(tryStartScale(250, 50, editor)).toBeNull()
  expect(turnsByHandles(editor, inner)).toBe(false)
})

test('nudging, aligning, flipping, and rotating leave it where it is', () => {
  const { editor } = harness
  editor.select([inner.id])
  editor.nudgeSelected(5, 0)
  editor.alignNodes([inner.id], 'horizontal', 'max')
  editor.flipNodes([inner.id], 'horizontal')
  editor.rotateNodes([inner.id], 90)
  expect(box(inner.id)).toEqual({ x: 10, y: 10, width: 40, height: 40, rotation: 0 })
  expect(editor.graph.getNode(inner.id)?.flipX).toBe(false)
})

test('the instance itself still moves and resizes', () => {
  const { editor } = harness
  harness.drag([instance.id], [210, 5], [260, 5])
  expect(box(instance.id).x).toBe(250)
  editor.select([instance.id])
  expect(tryStartResize(350, 100, editor)?.nodeId).toBe(instance.id)
  expect(turnsByHandles(editor, instance)).toBe(true)
})
