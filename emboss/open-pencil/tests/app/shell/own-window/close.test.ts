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
    holds: () => true,
    release: async () => undefined,
    settle: async () => {
      told.push('settled')
    },
    failed: (error) => failures.push(error),
    tell: ({ ask }) => told.push(ask)
  })
  return { close, told, failures, questions }
}

describe('closing the window', () => {
  test('goes at once with nothing to lose', async () => {
    const { close, told, questions } = closer({ unsaved: false })
    await close()
    expect(told).toEqual(['settled', 'leave'])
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
      settle: async () => {
        told.push('settled')
      },
      confirm: async () => false,
      holds: () => true,
      failed: () => undefined,
      tell: ({ ask }) => told.push(ask)
    })
    await close()
    expect(told).toEqual(['wait', 'stay'])
  })

  test('asks after all when something was done while it saved the last things', async () => {
    const told: string[] = []
    let unsaved = false
    const close = createWindowCloser({
      asks: () => unsaved,
      release: async () => undefined,
      settle: async () => {
        unsaved = true
      },
      confirm: async () => false,
      holds: () => true,
      failed: () => undefined,
      tell: ({ ask }) => told.push(ask)
    })
    await close()
    expect(told).toEqual(['wait', 'stay'])
  })

  test.each([
    [true, ['settled', 'leave']],
    [false, ['stay']]
  ])('waits for the question about unsaved work: %p', async (agreed, answer) => {
    const { close, told, questions } = closer({ unsaved: true })
    const closing = close()
    expect(told).toEqual(['wait'])
    questions[0].resolve(agreed)
    await closing
    expect(told).toEqual(['wait', ...answer])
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

  test.each([
    [true, 'leave'],
    [false, 'stay']
  ])('asks again when something was done after the answer: %p', async (second, answer) => {
    const told: string[] = []
    const answers = [true, second]
    let agreedTo = 0
    let edits = 0
    const close = createWindowCloser({
      asks: () => true,
      release: async () => undefined,
      settle: async () => {
        told.push('settled')
        // Someone goes on drawing while the last things are saved.
        if (edits === 0) edits++
      },
      confirm: async () => {
        agreedTo = edits
        return answers.shift() ?? false
      },
      holds: () => agreedTo === edits,
      failed: () => undefined,
      tell: ({ ask }) => told.push(ask)
    })
    await close()
    expect(told).toEqual(['wait', 'settled', ...(second ? ['settled'] : []), answer])
    expect(answers).toEqual([])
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
