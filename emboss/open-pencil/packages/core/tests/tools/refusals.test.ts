import { describe, expect, test } from 'bun:test'

import { getTool, setupToolTest } from '#core-tests/helpers/tools'
import * as v from 'valibot'

import { defineTool, ToolRefusedError } from '#core/tools/schema'

/** A tool that answers `answer`, at once or, with `later`, as a promise. */
function answering(answer: unknown, later = false) {
  return defineTool({
    name: 'answering',
    description: 'Answers',
    execution: { kind: later ? 'async' : 'sync', mutation: 'none' },
    input: v.strictObject({}),
    execute: () => (later ? Promise.resolve(answer) : answer)
  })
}

describe('a refused call', () => {
  test('fails, whether the tool answers at once or later', async () => {
    const { figma } = setupToolTest()
    expect(() => answering({ error: 'No' }).execute(figma, {})).toThrow(new ToolRefusedError('No'))
    const later = Promise.resolve(answering({ error: 'No' }, true).execute(figma, {}))
    await expect(later).rejects.toThrow(new ToolRefusedError('No'))
  })

  test('keeps an answer that says more than the reason', () => {
    const { figma } = setupToolTest()
    const partial = { error: 'Some failed', results: [1] }
    expect(answering(partial).execute(figma, {})).toEqual(partial)
  })

  test.each([
    ['get_node', { id: '0:404' }],
    ['describe', { id: '0:404' }],
    ['get_jsx', { id: '0:404' }],
    ['set_fill', { id: '0:404', color: '#fff' }],
    ['convert_to_components', { ids: ['0:404'] }]
  ])('%s fails for a layer that does not exist', async (name, args) => {
    const { figma } = setupToolTest()
    const call = Promise.try(() => getTool(name).execute(figma, args))
    await expect(call).rejects.toThrow('0:404')
  })
})
