import { afterEach, expect, test } from 'bun:test'

import { createBoards, firstPage, type Boards } from '#collab-tests/hosting/boards'
import { fields, guestOf } from '#collab-tests/hosting/edits'

let boards: Boards | null = null
afterEach(async () => {
  await boards?.close()
  boards = null
})

const phone = {
  type: 'PRESET',
  size: { width: 390, height: 844 },
  presetIdentifier: 'APPLE_IPHONE_14_MIDNIGHT',
  rotation: 'NONE'
}

const TAKEN = [
  null,
  phone,
  { type: 'PRESENTATION', rotation: 'NONE' },
  { ...phone, presetIdentifier: 'A_PHONE_OF_NEXT_YEAR', rotation: 'CCW_90' }
]
const REFUSED = [
  'PRESET',
  [],
  {},
  { type: 'PRESET' },
  { ...phone, type: 'TOASTER' },
  { ...phone, rotation: 'CW_45' },
  { ...phone, size: 5 },
  { ...phone, size: { width: 390 } },
  { ...phone, size: { width: 0, height: 844 } },
  { ...phone, size: { width: -390, height: 844 } },
  { ...phone, size: { width: Number.NaN, height: 844 } },
  { ...phone, size: { width: Infinity, height: 844 } },
  { ...phone, size: { width: 1e9, height: 844 } },
  { ...phone, presetIdentifier: 7 },
  { ...phone, presetIdentifier: '' },
  { ...phone, presetIdentifier: 'A'.repeat(129) },
  { ...phone, presetIdentifier: '<img src=x>' },
  { ...phone, picture: 'https://x.example/a.png' }
]

const grey = { r: 0.2, g: 0.2, b: 0.2, a: 1 }
const COLORS_TAKEN = [null, grey, { r: 0, g: 0, b: 0, a: 0 }, { r: 1, g: 1, b: 1, a: 1 }]
const COLORS_REFUSED = [
  '#333333',
  0,
  [0.2, 0.2, 0.2, 1],
  {},
  { r: 0.2, g: 0.2, b: 0.2 },
  { ...grey, r: 1.01 },
  { ...grey, g: -0.1 },
  { ...grey, b: Number.NaN },
  { ...grey, a: Infinity },
  { ...grey, r: '0.2' },
  { ...grey, r: null },
  { ...grey, name: 'grey' }
]

async function judged(field: 'prototypeDevice' | 'prototypeBackground', value: unknown) {
  boards ??= createBoards()
  const ann = await boards.host()
  await Promise.resolve()
  const { ydoc } = ann.room()
  const page = firstPage(ann.editor.graph)
  const sam = guestOf(ydoc)
  // A value put back to what it was asks for nothing.
  const changed = sam.edit((doc) => {
    const map = fields(doc, 'nodes', page)
    if (value === null) map.set('name', 'Screens')
    map.set(field, value)
  })
  return sam.judge(changed).kind
}

test("a guest may change a page's device to one that can be drawn, and to nothing else", async () => {
  for (const device of TAKEN)
    expect([device, await judged('prototypeDevice', device)]).toEqual([device, 'taken'])
  for (const device of REFUSED)
    expect([device, await judged('prototypeDevice', device)]).toEqual([device, 'refused'])
})

test('a guest may change the colour around prototypes to a colour, and to nothing else', async () => {
  for (const color of COLORS_TAKEN)
    expect([color, await judged('prototypeBackground', color)]).toEqual([color, 'taken'])
  for (const color of COLORS_REFUSED)
    expect([color, await judged('prototypeBackground', color)]).toEqual([color, 'refused'])
})
