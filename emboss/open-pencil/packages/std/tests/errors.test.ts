import { describe, expect, test } from 'bun:test'

import { errorMessage, isAbortError, isMemoryShortage, toError } from '@open-pencil/std/errors'

describe('errors', () => {
  test('errorMessage reads an Error’s message and turns anything else into text', () => {
    expect(errorMessage(new TypeError('bad'))).toBe('bad')
    expect(errorMessage('plain')).toBe('plain')
    expect(errorMessage(42)).toBe('42')
    expect(errorMessage(undefined)).toBe('undefined')
  })

  test('toError keeps an Error and wraps anything else', () => {
    const error = new RangeError('out')
    expect(toError(error)).toBe(error)
    const wrapped = toError('text')
    expect(wrapped).toBeInstanceOf(Error)
    expect(wrapped.message).toBe('text')
  })

  test('isAbortError recognises aborts and cancelled pickers', () => {
    const controller = new AbortController()
    controller.abort()
    expect(isAbortError(controller.signal.reason)).toBe(true)
    expect(isAbortError(new DOMException('cancelled', 'AbortError'))).toBe(true)
    expect(isAbortError(new DOMException('late', 'TimeoutError'))).toBe(false)
    expect(isAbortError(new Error('other'))).toBe(false)
    expect(isAbortError({ name: 'AbortError' })).toBe(false)
  })

  test.each([
    'Array buffer allocation failed',
    'Out of memory',
    'Invalid typed array length: 4294967296',
    'Invalid string length',
    'Cannot enlarge memory arrays',
    'WebAssembly.Memory.grow(): Maximum memory size exceeded',
    'WebAssembly.Memory(): could not allocate memory',
    'WebAssembly.instantiate(): Out of memory: Cannot allocate Wasm memory for new instance',
    'Aborted(OOM). Build with -sASSERTIONS for more info.',
    'Out of memory: a message cannot take 2147483648 bytes',
    'Uncaught RangeError: Array buffer allocation failed',
    'Out of memory: cannot take 8589934592 bytes',
    'allocation size overflow',
    'failed to grow memory'
  ])('isMemoryShortage recognises “%s”, also from a worker', (message) => {
    expect(isMemoryShortage(new RangeError(message))).toBe(true)
    expect(isMemoryShortage(message)).toBe(true)
  })

  test('isMemoryShortage takes no other error for one', () => {
    expect(isMemoryShortage(new RangeError('Invalid array length'))).toBe(false)
    // Firefox says these of damaged values too.
    expect(isMemoryShortage(new RangeError('invalid array length'))).toBe(false)
    const repeat = 'repeat count must be less than infinity and not overflow maximum string size'
    expect(isMemoryShortage(new RangeError(repeat))).toBe(false)
    expect(isMemoryShortage(new TypeError('null is not an object'))).toBe(false)
    expect(isMemoryShortage(new Error('The room could not grow'))).toBe(false)
    expect(isMemoryShortage(undefined)).toBe(false)
    expect(isMemoryShortage({ message: 'Out of memory' })).toBe(false)
  })

  test.each([
    'Out of memory',
    'out of memory',
    'OOM',
    'Array buffer allocation failed',
    'failed to allocate',
    'allocation size overflow',
    'Invalid typed array length: 5',
    'Invalid string length',
    'Cannot enlarge memory arrays',
    'Aborted(OOM)',
    'failed to grow memory',
    'Out of memory: cannot take 5 bytes',
    'WebAssembly.Memory.grow(): Maximum memory size exceeded'
  ])('isMemoryShortage is not taken in by a document that holds “%s”', (value) => {
    class UnwritableValueError extends Error {
      override readonly name = 'UnwritableValueError'
    }
    expect(isMemoryShortage(new UnwritableValueError(value))).toBe(false)
    for (const error of [Error, RangeError, TypeError]) {
      expect(isMemoryShortage(new error(`Invalid value "${value}" for enum "Trigger"`))).toBe(false)
      expect(isMemoryShortage(new error(`Outside uint range: ${value}`))).toBe(false)
      expect(isMemoryShortage(new error(`${value} is not a page of this document`))).toBe(false)
    }
    expect(isMemoryShortage(new TypeError(value))).toBe(false)
  })
})
