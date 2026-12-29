import { afterEach, expect, test } from 'bun:test'

import { allocateBytes } from '@open-pencil/std/arrays'
import { isMemoryShortage } from '@open-pencil/std/errors'

const real = globalThis.Uint8Array
afterEach(() => {
  globalThis.Uint8Array = real
})

function errorOf(run: () => unknown): unknown {
  try {
    run()
  } catch (error) {
    return error
  }
  return undefined
}

test('allocateBytes gives a buffer of zeros', () => {
  expect(allocateBytes(3)).toEqual(new Uint8Array([0, 0, 0]))
  expect(allocateBytes(0)).toHaveLength(0)
})

test('allocateBytes reports missing room as a shortage, whatever the browser says of it', () => {
  expect(isMemoryShortage(errorOf(() => allocateBytes(2 ** 52)))).toBe(true)
  for (const said of ['invalid array length', 'something no browser has said yet']) {
    globalThis.Uint8Array = new Proxy(real, {
      construct() {
        throw new RangeError(said)
      }
    })
    expect(isMemoryShortage(errorOf(() => allocateBytes(10)))).toBe(true)
  }
})

test.each([-1, 1.5, Number.NaN, Infinity, 2 ** 60, '5', null, { length: 5 }])(
  'allocateBytes takes %p for a mistake, not for a shortage',
  (length) => {
    const error = errorOf(() => allocateBytes(length as number))
    expect(error).toBeInstanceOf(TypeError)
    expect(isMemoryShortage(error)).toBe(false)
  }
)
