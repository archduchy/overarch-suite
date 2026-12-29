import { describe, expect, test } from 'bun:test'

import { createEditorStore, layer } from '#tests/helpers/ask/document'
import { openPalette } from '#tests/helpers/ask/palette'
import {
  ABOUT_THE_APP,
  ABOUT_THE_DRAWING,
  DELETED_ALREADY,
  TO_DELETE
} from '#tests/helpers/ask/phrases/subjects'

const store = createEditorStore()
store.select([layer(store, {})])
const palette = openPalette(store)

const ids = (said: string) => palette.answers(said).map(({ id }) => id)
const best = (said: string) =>
  palette.headings(said)[0] === 'Best match' ? ids(said)[0] : undefined

const OF_THE_APP = /^(?:theme-|settings$|show\.(?:app-|language|my-name))/

describe('a question about the design', () => {
  test.each(ABOUT_THE_DRAWING)('"%s" is answered in the design, by %s', (said, answer) => {
    expect(ids(said)[0]).toBe(answer as string)
  })

  test.each([
    ...ABOUT_THE_DRAWING.map(([said]) => said),
    'change the language of this text',
    'translate my text'
  ])('"%s" is never surely a setting of the app', (said) => {
    expect(best(said) ?? '').not.toMatch(OF_THE_APP)
  })
})

test.each(ABOUT_THE_APP)('"%s" is about the app, and finds %s', (said, answer) => {
  expect(ids(said)[0]).toBe(answer as string)
})

describe('taking something away', () => {
  test.each(DELETED_ALREADY)('"%s" tells of it, and brings it back', (said) => {
    expect(ids(said)[0]).toBe('edit.undo')
  })

  test('told of is never surely answered with deleting more', () => {
    for (const said of [...DELETED_ALREADY, 'i removed the background', 'i cut the picture']) {
      expect(best(said) ?? '').not.toMatch(/^(?:selection\.delete|cut|picture\.remove-background)$/)
    }
  })

  test.each(TO_DELETE)('"%s" asks for it, and never for another one', (said) => {
    expect(ids(said)[0]).toBe('selection.delete')
  })

  test('"delete the comment" is about comments', () => {
    expect(ids('delete the comment')[0]).toBe('tool.COMMENT')
  })
})

describe('leaving without saving', () => {
  test.each(["don't save", 'do not save this', 'how do i not save'])(
    '"%s" does not save',
    (said) => {
      expect(ids(said)[0]).toBe('close')
      expect(best(said) ?? '').not.toMatch(/^save/)
    }
  )

  test.each([
    ['close without saving', 'close'],
    ['save', 'save'],
    ['save without closing', 'save'],
    ['save this', 'save'],
    ['dont let me lose my work', 'save']
  ])('"%s" finds %s', (said, answer) => {
    expect(best(said)).toBe(answer)
  })
})

test.each([
  ['make it longer', 'show.size'],
  ['longer', 'show.size'],
  ['turn it into a circle', 'tool.ELLIPSE'],
  ['turn into a square', 'tool.RECTANGLE'],
  ['turn this into a picture', 'export-png'],
  ['not together any more', 'selection.ungroup']
])('"%s" finds %s and not what only sounds alike', (said, answer) => {
  expect(ids(said)[0]).toBe(answer)
})

test('"turn this into a star" is not surely a picture', () => {
  expect(best('turn this into a star')).not.toBe('export-png')
})

describe('every answer', () => {
  test('says where it is in full', () => {
    const cut = [...palette.items.value.values()].filter(({ description }) =>
      /[,:]\s*$/.test(description ?? '')
    )
    expect(cut.map(({ id }) => id)).toEqual([])
    expect(palette.items.value.get('show.picture-look')?.description).toBe(
      'Panel on the right, Picture'
    )
  })

  test('does something when it is chosen', () => {
    const dead = [...palette.items.value.values()].filter(({ onSelect }) => !onSelect)
    expect(dead.map(({ id }) => id)).toEqual([])
  })

  test.each(['theme', 'preferences', 'isometric', 'auto arrange'])(
    'to "%s", the name of a submenu, runs something',
    (said) => {
      const [first] = palette.answers(said)
      expect(first.onSelect).toBeDefined()
    }
  )
})
