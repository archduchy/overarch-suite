import { afterEach, describe, expect, test } from 'bun:test'

import { FIG_PICTURES_WITHOUT_ROOM } from '@open-pencil/core/io/formats/fig'
import type { FigLeftOutValue } from '@open-pencil/fig'
import { SceneGraph } from '@open-pencil/scene-graph'
import { asDouble } from '@open-pencil/test-support/doubles'

import {
  createSavedWithoutNotice,
  savedWithoutMessage,
  type SavedWithout
} from '@/app/document/io/save/left-out'
import { createEditorStore, type EditorStore } from '@/app/editor/session'
import { toast } from '@/app/shell/ui'

import { settle } from '#tests/helpers/async'
import { clearToasts } from '#tests/helpers/toasts'

const stores: EditorStore[] = []

afterEach(() => {
  for (const store of stores.splice(0)) store.dispose()
  clearToasts()
})

const value = (name: string, field = 'fills'): FigLeftOutValue => ({ name, field })

describe('what a save says it left out', () => {
  test.each([
    [[value('Card')], 'Saved, but 1 value was damaged and could not be kept. In: Card.'],
    [
      [value('Card'), value('Card', 'effects'), value('Title')],
      'Saved, but 3 values were damaged and could not be kept. In: Card, Title.'
    ],
    [
      ['A', 'B', 'C', 'D', 'E'].map((name) => value(name)),
      'Saved, but 5 values were damaged and could not be kept. In: A, B, C and 2 more.'
    ],
    [[value(''), value('  ')], 'Saved, but 2 values were damaged and could not be kept.'],
    [
      [value('A text layer\nis named after all of what it says')],
      'Saved, but 1 value was damaged and could not be kept. In: A text layer is named after all….'
    ],
    [
      [value('', FIG_PICTURES_WITHOUT_ROOM), value('', FIG_PICTURES_WITHOUT_ROOM)],
      'Saved, but 2 pictures were left out, because the file has no room for more.'
    ],
    [
      [value('Card'), value('', FIG_PICTURES_WITHOUT_ROOM)],
      'Saved, but 1 value was damaged and could not be kept. In: Card. ' +
        'Saved, but 1 picture was left out, because the file has no room for more.'
    ]
  ])('counts the values and names their layers', (values, message) => {
    expect(savedWithoutMessage(values)).toBe(message)
  })
})

describe('the notice of a document’s saves', () => {
  const shown = () => toast.toasts.value.length
  const autosaved = (...values: FigLeftOutValue[]): SavedWithout => ({ values, byHand: false })

  test('comes after every save by hand', () => {
    const notice = createSavedWithoutNotice()
    notice({ values: [value('Card')], byHand: true })
    expect(toast.toasts.value.at(-1)?.message).toContain('Saved, but 1 value')
    clearToasts()
    notice({ values: [value('Card')], byHand: true })
    expect(shown()).toBe(1)
  })

  test('comes once after autosaves, until one leaves out something new', () => {
    const notice = createSavedWithoutNotice()
    const told = (saved: SavedWithout) => {
      clearToasts()
      notice(saved)
      return shown()
    }
    expect(told(autosaved(value('Card')))).toBe(1)
    expect(told(autosaved(value('Card')))).toBe(0)
    expect(told(autosaved(value('Card'), value('Title')))).toBe(1)
    expect(told(autosaved(value('Title')))).toBe(0)
    expect(told(autosaved(value('Card', 'effects')))).toBe(1)
    // Another layer of the same name.
    expect(told(autosaved(value('Card'), value('Card')))).toBe(1)
  })
})

describe('a document saved to a file', () => {
  /** A document of one layer named Card, in a file, and what its saves tell. */
  async function opened() {
    const graph = new SceneGraph()
    const card = graph.createNode('RECTANGLE', graph.getPages()[0].id, { name: 'Card' })
    const store = createEditorStore(graph)
    stores.push(store)
    const handle = asDouble<FileSystemFileHandle>({
      name: 'Cards.fig',
      getFile: async () => new File([], 'Cards.fig', { lastModified: 1 }),
      createWritable: async () => asDouble<FileSystemWritableFileStream>(new WritableStream())
    })
    store.setDocumentSource('Cards.fig', 'fig', handle)
    await settle()
    const told: SavedWithout[] = []
    store.onSavedWithout((saved) => void told.push(saved))
    return { store, told, damage: () => graph.updateNode(card.id, { fills: 'red' as never }) }
  }

  test('tells what it left out, and whether the person asked for the save', async () => {
    const { store, told, damage } = await opened()
    damage()
    expect(await store.saveFigFile()).toBe(true)
    expect(await store.saveFigFile({ unattended: true })).toBe(true)
    const values = [value('Card')]
    expect(told).toEqual([
      { values, byHand: true },
      { values, byHand: false }
    ])
    expect(store.getValuesLeftOut()).toEqual(values)
  })

  test('tells nothing when the file holds everything', async () => {
    const { store, told } = await opened()
    expect(await store.saveFigFile()).toBe(true)
    expect(told).toEqual([])
    expect(store.getValuesLeftOut()).toEqual([])
  })
})
