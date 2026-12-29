import { afterAll, beforeAll, describe, expect, test } from 'bun:test'

import { Window } from 'happy-dom'
import { effectScope, nextTick, ref } from 'vue'

import { asDouble } from '@open-pencil/test-support/doubles'

import { useInlineRename } from '#vue/editor/inline-rename'

const saved = Object.getOwnPropertyDescriptor(globalThis, 'HTMLInputElement')
let dom: Window

beforeAll(() => {
  dom = new Window()
  Object.defineProperty(globalThis, 'HTMLInputElement', {
    configurable: true,
    writable: true,
    value: Reflect.get(dom, 'HTMLInputElement')
  })
})

afterAll(async () => {
  if (saved) Object.defineProperty(globalThis, 'HTMLInputElement', saved)
  else Reflect.deleteProperty(globalThis, 'HTMLInputElement')
  await dom.happyDOM.close()
})

function field(value: string): HTMLInputElement {
  const input: unknown = dom.document.createElement('input')
  if (!(input instanceof HTMLInputElement)) throw new Error('No input')
  input.value = value
  return input
}

function setUp(onCommit?: (id: string, name: string) => void) {
  const enabled = ref(true)
  const names: string[] = []
  const rename = effectScope().run(() =>
    useInlineRename<string>(onCommit ?? ((_id, name) => names.push(name)), {
      enabled: () => enabled.value
    })
  )
  if (!rename) throw new Error('No rename')
  return { rename, enabled, names }
}

test('renames, and leaves a name that did not change alone', () => {
  const { rename, names } = setUp()
  rename.start('a', 'Old')
  rename.commit('a', field('New'))
  rename.start('a', 'New')
  rename.commit('a', field('New'))
  expect(names).toEqual(['New'])
  expect(rename.editingId.value).toBeNull()
})

test('starts no rename while names cannot change', () => {
  const { rename, enabled } = setUp()
  enabled.value = false
  rename.start('a', 'Old')
  expect(rename.editingId.value).toBeNull()
})

test('closes a rename under way, without its text, once names cannot change', async () => {
  const { rename, enabled, names } = setUp()
  rename.start('a', 'Old')
  enabled.value = false
  await nextTick()
  expect(rename.editingId.value).toBeNull()
  rename.commit('a', field('New'))
  expect(names).toEqual([])
})

test('closes the field even when the rename is refused', () => {
  const { rename } = setUp(() => {
    throw new Error('refused')
  })
  rename.start('a', 'Old')
  expect(() => rename.commit('a', field('New'))).toThrow('refused')
  expect(rename.editingId.value).toBeNull()
})

describe('Tab in a name', () => {
  /** Two names, `a` then `b`, with the field open on `a`; `press` sends its field a key. */
  function named(withTab = true) {
    const saved: string[] = []
    const rename = effectScope().run(() =>
      useInlineRename<string>((id, name) => saved.push(`${id}=${name}`), {
        onTab: withTab
          ? (id, backwards) => {
              if (id === 'a' && !backwards) rename?.start('b', 'B')
              if (id === 'b' && backwards) rename?.start('a', 'A')
            }
          : undefined
      })
    )
    if (!rename) throw new Error('No rename')
    rename.start('a', 'A')
    const press = (value: string, init: { shiftKey?: boolean; isComposing?: boolean } = {}) => {
      const input = field(value)
      let prevented = false
      rename.onKeydown(
        asDouble<KeyboardEvent>({
          code: 'Tab',
          target: input,
          ...init,
          preventDefault: () => (prevented = true)
        })
      )
      return prevented
    }
    return { rename, saved, press }
  }

  test('saves the name and goes on to the next, back with Shift', () => {
    const { rename, saved, press } = named()
    expect(press('First')).toBe(true)
    expect([saved, rename.editingId.value]).toEqual([['a=First'], 'b'])
    press('B', { shiftKey: true })
    expect([saved, rename.editingId.value]).toEqual([['a=First'], 'a'])
  })

  test('ends the renaming past the last name, with it saved', () => {
    const { rename, saved, press } = named()
    press('A')
    press('Last')
    expect([saved, rename.editingId.value]).toEqual([['b=Last'], null])
  })

  test('leaves Tab to an input method, and to a list that does not take it', () => {
    const composing = named()
    expect(composing.press('First', { isComposing: true })).toBe(false)
    const plain = named(false)
    expect(plain.press('First')).toBe(false)
    expect([composing, plain].map(({ rename, saved }) => [rename.editingId.value, saved])).toEqual([
      ['a', []],
      ['a', []]
    ])
  })
})
