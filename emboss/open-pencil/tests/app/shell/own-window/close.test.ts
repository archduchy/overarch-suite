import { describe, expect, test } from 'bun:test'

import { createWindowCloser } from '@/app/shell/own-window/close'

function closer({ unsaved }: { unsaved: boolean }) {
  const told: string[] = []
  const failures: unknown[] = []
  const questions: ReturnType<typeof Promise.withResolvers<boolean>>[] = []
  const close = createWindowCloser({
    asks: () => unsaved,
    confirm: () => {
      const question = Promise.withResolvers<boolean>()
      questions.push(question)
      return question.promise
    },
    release: async () => undefined,
    failed: (error) => failures.push(error),
    tell: ({ ask }) => told.push(ask)
  })
  return { close, told, failures, questions }
}

describe('closing the window', () => {
  test('goes at once with nothing to lose', async () => {
    const { close, told, questions } = closer({ unsaved: false })
    await close()
    expect(told).toEqual(['leave'])
    expect(questions).toHaveLength(0)
  })

  test('asks after all when something was done while it tidied up', async () => {
    const told: string[] = []
    let unsaved = false
    const close = createWindowCloser({
      asks: () => unsaved,
      release: async () => {
        unsaved = true
      },
      confirm: async () => false,
      failed: () => undefined,
      tell: ({ ask }) => told.push(ask)
    })
    await close()
    expect(told).toEqual(['wait', 'stay'])
  })

  test.each([
    [true, 'leave'],
    [false, 'stay']
  ])('waits for the question about unsaved work: %p', async (agreed, answer) => {
    const { close, told, questions } = closer({ unsaved: true })
    const closing = close()
    expect(told).toEqual(['wait'])
    questions[0].resolve(agreed)
    await closing
    expect(told).toEqual(['wait', answer])
  })

  test('keeps the one question when asked again, and asks anew after staying', async () => {
    const { close, told, questions } = closer({ unsaved: true })
    const closing = close()
    await close()
    expect(told).toEqual(['wait', 'wait'])
    expect(questions).toHaveLength(1)
    questions[0].resolve(false)
    await closing
    void close()
    expect(questions).toHaveLength(2)
    expect(told).toEqual(['wait', 'wait', 'stay', 'wait'])
  })

  test('stays when saving fails', async () => {
    const { close, told, failures, questions } = closer({ unsaved: true })
    const closing = close()
    const error = new Error('Write failed')
    questions[0].reject(error)
    await closing
    expect(told).toEqual(['wait', 'stay'])
    expect(failures).toEqual([error])
  })
})
