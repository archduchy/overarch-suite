import { afterEach, describe, expect, test } from 'bun:test'

import { toast } from '@/app/shell/ui'

import { createEditorStore, layer, nodeOf } from '#tests/helpers/ask/document'
import { openPalette } from '#tests/helpers/ask/palette'
import { clearToasts } from '#tests/helpers/toasts'

afterEach(clearToasts)

/** The palette over a document with one rectangle, a text, and a group. */
function open() {
  const store = createEditorStore()
  const group = layer(store, { type: 'GROUP', x: 400 })
  layer(store, { parent: group })
  const made = {
    box: layer(store, {}),
    text: layer(store, { type: 'TEXT', text: 'Hi', x: 200 }),
    group
  }
  const palette = openPalette(store)
  const first = (said: string) => palette.answers(said)[0]
  return { ...palette, ...made, first }
}

const told = () => toast.toasts.value.map(({ message }) => message)

describe('what is typed by name', () => {
  test.each([
    ['Duplicate', 'selection.duplicate'],
    ['Zoom to fit', 'view.zoomFit'],
    ['zoom in', 'zoom-in'],
    ['Save as', 'save-as'],
    ['Copy', 'copy'],
    ['Pen', 'tool.PEN'],
    ['Group selection', 'selection.group']
  ])('"%s" comes first', (name, id) => {
    expect(open().first(name)).toMatchObject({ id })
  })

  test('comes first for every command, whatever the phrases say', () => {
    const { items, answers } = open()
    const lost = [...items.value.values()].filter(({ label }) => {
      const found = answers(label)[0]
      return found?.label.toLowerCase() !== label.toLowerCase()
    })
    expect(lost.map(({ label }) => label)).toEqual([])
  })

  test('comes before phrases from its first letters on', () => {
    const { answers } = open()
    expect(answers('dup')[0].id).toBe('selection.duplicate')
    expect(answers('zoom').every(({ label }) => label.toLowerCase().includes('zoom'))).toBe(true)
    expect(answers('export').map(({ id }) => id)).toEqual(
      expect.arrayContaining(['export-png', 'export-svg'])
    )
  })
})

describe('kinds of answers', () => {
  test('say whether they run, show a place, or need something picked', () => {
    const { store, first, box, text } = open()
    expect(first('draw a circle').hint).toBe('Run')
    expect(first('make it round').hint).toBe('Pick a layer first')
    expect(first('change the font').hint).toBe('Pick a text first')
    store.select([box])
    expect(first('make it round').hint).toBe('Show me')
    expect(first('put a shadow on it').hint).toBe('Run')
    expect(first('change the font').hint).toBe('Pick a text first')
    store.select([text])
    expect(first('change the font').hint).toBe('Show me')
  })

  test('tell what to pick, and change nothing', () => {
    const { first, store, box } = open()
    const answer = first('put a shadow on it')
    expect(answer.disabled).toBe(false)
    answer.onSelect?.()
    expect(told()).toEqual(['Click a layer on the canvas first, then ask again.'])
    expect(nodeOf(store, box).effects).toEqual([])
  })

  test('say that a view-only document cannot be changed', () => {
    const { store, first, box } = open()
    store.select([box])
    store.setReadOnly(true)
    for (const said of ['put a shadow on it', 'make it round', 'delete this', 'add a page']) {
      expect(first(said).hint).toBe('View only')
    }
    expect(first('zoom out').hint).toBe('Run')
  })
})

test.each([
  ['change the colour', 'change the color'],
  ['centre it', 'center it'],
  ['make it grey', 'make it gray']
])('"%s" and "%s" get the same answers', (british, american) => {
  const { answers } = open()
  const ids = (said: string) => answers(said).map(({ id }) => id)
  expect(ids(british)).toEqual(ids(american))
})

test('pages are offered where there is a list of them, which a deck has not', () => {
  const { store, items } = open()
  expect([...items.value.keys()]).toEqual(expect.arrayContaining(['show.pages', 'show.page-add']))
  store.setDocumentKind('slides')
  expect(items.value.has('show.pages')).toBe(false)
  expect(items.value.has('show.page-add')).toBe(false)
  expect(items.value.has('show.layers')).toBe(true)
})

describe('when nothing fits', () => {
  test('it says so and offers somewhere to begin', () => {
    const { answers, headings } = open()
    expect(headings('xylophone')).toEqual([
      'I could not find that. Try other words, or one of these:'
    ])
    expect(answers('xylophone').map(({ id }) => id)).toEqual([
      'tool.TEXT',
      'tool.RECTANGLE',
      'place',
      'tour.start',
      'help-shortcuts'
    ])
  })

  test.each(['bake a cake', 'what is the weather', 'order a pizza', 'play some music', 'asdfgh'])(
    'it is not sure about "%s"',
    (said) => {
      expect(open().headings(said)).not.toContain('Best match')
    }
  )

  test('it never lists more than eight answers', () => {
    const { answers } = open()
    for (const said of ['text', 'the', 'a', 'make', 'selection', 'line']) {
      expect(answers(said).length).toBeLessThanOrEqual(8)
    }
  })
})

test('an untouched palette lists what it always did', () => {
  const { palette, groups } = open()
  expect(palette.filteredGroups.value.flatMap(({ items }) => items)).toEqual(
    groups.value.flatMap(({ items }) => items).slice(0, 12)
  )
})
