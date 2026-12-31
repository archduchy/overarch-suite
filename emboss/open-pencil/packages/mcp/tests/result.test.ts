import { describe, expect, test } from 'bun:test'

import * as v from 'valibot'

import { imageResult, MAX_RESULT_BYTES, ok } from '#mcp/result'

const errorSchema = v.pipe(v.string(), v.parseJson(), v.object({ error: v.string() }))

describe('MCP result formatting', () => {
  test('returns structured errors for oversized text results', () => {
    const result = ok({ payload: 'x'.repeat(MAX_RESULT_BYTES) }, 'large_tool')

    expect(result.isError).toBe(true)
    expect(result.content[0].type).toBe('text')
    if (result.content[0].type !== 'text') throw new Error('Expected text result')
    const error = v.parse(errorSchema, result.content[0].text)
    expect(error.error).toContain('large_tool')
    expect(error.error).toContain('too large')
  })

  test('puts the facts of a compared picture beside it', () => {
    const picture = { base64: 'AAAA', mimeType: 'image/png', byteLength: 3, changedRatio: 0.2 }
    const image = { type: 'image' as const, data: 'AAAA', mimeType: 'image/png' }
    expect(imageResult('export_image', picture)?.content).toEqual([image])
    expect(imageResult('diff_pixels', picture)?.content).toEqual([
      image,
      { type: 'text', text: JSON.stringify({ changedRatio: 0.2 }, null, 2) }
    ])
  })
})
