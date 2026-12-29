import { expect, test } from 'bun:test'

import { Window } from 'happy-dom'

import { propertySectionActions } from '#vue/primitives/PropertySection'
import { registerPropertySection } from '#vue/primitives/PropertySection/registry'

function section() {
  const element: unknown = new Window().document.createElement('section')
  const calls: string[] = []
  const actions = {
    open: () => void calls.push('open'),
    close: () => void calls.push('close'),
    toggle: () => void calls.push('toggle')
  }
  return { element: element as Element, actions, calls }
}

test('a section opens from its element while it is mounted', () => {
  const { element, actions, calls } = section()
  expect(propertySectionActions(element)).toBeUndefined()
  const unregister = registerPropertySection(element, actions)
  propertySectionActions(element)?.open()
  expect(calls).toEqual(['open'])
  unregister()
  expect(propertySectionActions(element)).toBeUndefined()
})

test('a section replaced on the same element outlives the one before it', () => {
  const before = section()
  const after = section()
  const unregister = registerPropertySection(before.element, before.actions)
  registerPropertySection(before.element, after.actions)
  unregister()
  expect(propertySectionActions(before.element)).toBe(after.actions)
})
