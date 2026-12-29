import { expect, test } from 'bun:test'

import { extractSlideSettings } from '#fig/node-change/slides/index'
import { notesRecord } from '#fig/node-change/slides/notes'

test('notes put each item of a nested list on a line of its own', () => {
  const text = (value: string) => ({ type: 'text', text: value })
  const item = (...children: unknown[]) => ({ type: 'listitem', children })
  const list = (...children: unknown[]) => ({ type: 'list', children })
  const root = {
    type: 'root',
    children: [
      list(item(text('A')), item(list(item(text('B')), item(text('C'))))),
      { type: 'paragraph', children: [text('D'), { type: 'linebreak' }, text('E')] }
    ]
  }
  const settings = extractSlideSettings({
    type: 'SLIDE',
    slideSpeakerNotes: JSON.stringify({ root })
  })
  expect(settings?.notes).toBe('A\nB\nC\nD\nE')
})

test('notes too long for a file are said to be so, before memory runs out on them', () => {
  expect(() => notesRecord('\n'.repeat(1_000_000))).toThrow('too long')
  expect(() => notesRecord('a'.repeat(50_000_001))).toThrow('too long')
  const settings = extractSlideSettings({
    type: 'SLIDE',
    slideSpeakerNotes: notesRecord('one\ntwo')
  })
  expect(settings?.notes).toBe('one\ntwo')
})
