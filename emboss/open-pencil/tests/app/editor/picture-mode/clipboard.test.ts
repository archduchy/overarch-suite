import { afterEach, beforeEach, describe, expect, test } from 'bun:test'

import {
  copyFromPicture,
  cutFromPicture,
  pasteClipboardIntoPicture,
  pasteIntoPicture
} from '@/app/editor/picture-mode/clipboard'

import { BLUE, CLEAR, drag, GREEN, labels, openHalves } from '#tests/helpers/picture-mode/session'
import { toasts } from '#tests/helpers/picture/document'
import { clearToasts } from '#tests/helpers/toasts'

/** A clipboard of the test's own; the real one is never touched. */
class Item {
  readonly types: string[]
  constructor(private readonly parts: Record<string, Blob>) {
    this.types = Object.keys(parts)
  }
  getType(type: string): Promise<Blob> {
    return Promise.resolve(this.parts[type])
  }
}

const NAMES = ['navigator', 'ClipboardItem'] as const
const saved = new Map<string, PropertyDescriptor | undefined>()
let held: Item[] = []
let refuses = false

beforeEach(() => {
  held = []
  refuses = false
  const clipboard = {
    write: async (items: Item[]) => {
      if (refuses) throw new Error('Not allowed')
      held = items
    },
    read: async () => held
  }
  const stand = { navigator: { clipboard }, ClipboardItem: Item }
  for (const name of NAMES) {
    saved.set(name, Object.getOwnPropertyDescriptor(globalThis, name))
    Object.defineProperty(globalThis, name, {
      configurable: true,
      writable: true,
      value: stand[name]
    })
  }
})

afterEach(() => {
  for (const [name, descriptor] of saved) {
    if (descriptor) Object.defineProperty(globalThis, name, descriptor)
    else Reflect.deleteProperty(globalThis, name)
  }
  clearToasts()
})

const SQUARE = [
  [4, 4],
  [12, 12]
] as const

describe('the clipboard in picture mode', () => {
  test('cut pixels come back where they were', async () => {
    const { store, mode, session } = await openHalves()
    drag(mode, 'rectangle', SQUARE)
    await cutFromPicture(store)
    expect(held[0].types).toEqual(['image/png'])
    expect(session.colorAt(8, 8)).toEqual(CLEAR)
    expect(session.colorAt(20, 8)).toEqual(BLUE)
    drag(mode, 'rectangle', [[60, 60]])
    await pasteClipboardIntoPicture(store)
    expect(session.colorAt(8, 8)).toEqual(BLUE)
    expect(toasts()).toEqual([])
  })

  test('a copy leaves the pixels and the history alone', async () => {
    const { store, mode, session } = await openHalves()
    drag(mode, 'rectangle', SQUARE)
    const before = labels(store)
    await copyFromPicture(store)
    expect(held).toHaveLength(1)
    expect(session.colorAt(8, 8)).toEqual(BLUE)
    expect(labels(store)).toEqual(before)
  })

  test('nothing is cut that could not be copied', async () => {
    const { store, mode, session } = await openHalves()
    drag(mode, 'rectangle', SQUARE)
    refuses = true
    await cutFromPicture(store)
    expect(session.colorAt(8, 8)).toEqual(BLUE)
    expect(toasts()).toEqual(['The clipboard could not be used.'])
  })

  test('something that is no picture is not pasted', async () => {
    const { store, session } = await openHalves()
    await pasteIntoPicture(store, null)
    await pasteIntoPicture(store, new Blob(['hello']))
    expect(new Set(toasts())).toEqual(new Set(['There is no picture to paste.']))
    expect(session.colorAt(40, 8)).toEqual(GREEN)
  })
})
