import { afterAll, beforeAll, beforeEach, expect, test } from 'bun:test'

import { Window } from 'happy-dom'

import { useLeftField } from '@/components/commands/left-field'

const saved = Object.getOwnPropertyDescriptor(globalThis, 'document')
const dom = new Window()
const page = dom.document

beforeAll(() => {
  Object.defineProperty(globalThis, 'document', { configurable: true, value: page })
})
afterAll(async () => {
  if (saved) Object.defineProperty(globalThis, 'document', saved)
  else Reflect.deleteProperty(globalThis, 'document')
  await dom.happyDOM.close()
})

function byId(id: string) {
  const element = page.getElementById(id)
  if (!(element instanceof dom.HTMLElement)) throw new Error(`No #${id}`)
  return element
}

/** A number field while its number is typed: the field itself has no role and takes no focus. */
beforeEach(() => {
  page.body.innerHTML = `
    <div id="field" data-slot="root" data-editing>
      <span><input id="typed" role="spinbutton" data-editing /></span>
    </div>
    <input id="other" />`
  byId('typed').focus()
})

/** Opens the palette, which makes the field commit its number and drop its input. */
function open(left: ReturnType<typeof useLeftField>) {
  left.remember()
  byId('typed').remove()
  const field = byId('field')
  field.removeAttribute('data-editing')
  field.setAttribute('role', 'spinbutton')
  field.setAttribute('tabindex', '0')
}

test('a palette closed with nothing chosen goes back to the number field it left', async () => {
  const left = useLeftField()
  open(left)
  expect(page.activeElement).toBe(page.body)
  await left.goBack()
  expect(page.activeElement.id).toBe('field')
})

test('something that was chosen decides itself where the focus goes', async () => {
  const left = useLeftField()
  open(left)
  left.forget()
  await left.goBack()
  expect(page.activeElement).toBe(page.body)
})

test('a field that took the focus meanwhile keeps it', async () => {
  const left = useLeftField()
  open(left)
  byId('other').focus()
  await left.goBack()
  expect(page.activeElement.id).toBe('other')
})

test('a palette opened from elsewhere goes back to no number field', async () => {
  const left = useLeftField()
  open(left)
  await left.goBack()
  byId('other').focus()
  left.remember()
  byId('other').blur()
  await left.goBack()
  expect(page.activeElement).toBe(page.body)
})
