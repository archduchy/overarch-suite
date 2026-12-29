import { describe, expect, test } from 'bun:test'

import type { DiagnosticEvent } from '@/app/diagnostics'
import { errorDetailsText } from '@/app/shell/crash/details'
import { lastCrashError, loggedErrorText } from '@/app/shell/crash/last-run'

function runtimeError(appSession: string, message: string, timestamp: number): DiagnosticEvent {
  return {
    id: `${appSession}-${timestamp}`,
    category: 'runtime',
    level: 'error',
    name: 'runtime.error',
    timestamp,
    attributes: { errorName: 'TypeError', message, stack: null, appSession, appVersion: '1.2.3' }
  }
}

describe('the error that ended the last run', () => {
  test('is the newest one a crashed session logged', () => {
    const events = [
      runtimeError('crashed', 'newer', 20),
      runtimeError('crashed', 'older', 10),
      runtimeError('closed', 'newest', 30)
    ]
    expect(lastCrashError(events, new Set(['crashed']))?.message).toBe('newer')
    expect(lastCrashError(events, new Set(['other']))).toBeNull()
  })

  test('copies with its version, name, and message', () => {
    const last = lastCrashError([runtimeError('crashed', 'boom', 1)], new Set(['crashed']))
    if (!last) throw new Error('No error found')
    expect(loggedErrorText(last)).toBe('Version 1.2.3\nTypeError: boom')
  })
})

describe('the details of a caught error', () => {
  test('name the error once, and each cause', () => {
    const error = new Error('outer', { cause: new TypeError('inner') })
    const text = errorDetailsText(error)
    expect(text).toStartWith('Version ')
    expect(text.split('Error: outer')).toHaveLength(2)
    expect(text).toContain('Caused by: TypeError: inner')
  })

  test('end when an error causes itself', () => {
    const error = new Error('loop')
    error.cause = error
    expect(errorDetailsText(error)).not.toContain('Caused by')
  })
})
